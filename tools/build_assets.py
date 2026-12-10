"""HD portrait + smooth eye frames.
Real-ESRGAN (animevideov3, NumPy) for super-resolution, DIS optical flow for in-between gaze frames."""
import cv2, numpy as np, os, sys, json, time
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from esrgan_np import load_pth, upscale

frames_dir, weights, out = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(os.path.join(out, 'eyes'), exist_ok=True)
for f in os.listdir(os.path.join(out, 'eyes')): os.remove(os.path.join(out, 'eyes', f))
P = load_pth(weights); S = 4
fs = sorted(os.listdir(frames_dir)); frames = [cv2.imread(os.path.join(frames_dir, f)) for f in fs]
H, W = frames[0].shape[:2]

# ── 1. align to frame 0 (eye band ignored)
ref = cv2.cvtColor(frames[0], cv2.COLOR_BGR2GRAY).astype(np.float32); win = cv2.createHanningWindow((W, H), cv2.CV_32F)
aligned = []
for f in frames:
    g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).astype(np.float32); a, b = ref.copy(), g.copy()
    a[200:290, 100:260] = 0; b[200:290, 100:260] = 0
    (dx, dy), _ = cv2.phaseCorrelate(a * win, b * win)
    aligned.append(cv2.warpAffine(f, np.float32([[1, 0, -dx], [0, 1, -dy]]), (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE))

def clean(img):
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB); L, a, b = cv2.split(lab)
    L = cv2.fastNlMeansDenoising(L, None, 6, 7, 21)
    # chroma: kill the GIF dither, then smooth edge-aware (guided by luma) so skin tone is even
    a = cv2.medianBlur(a, 9); b = cv2.medianBlur(b, 9)
    a = cv2.ximgproc.guidedFilter(L, a, 10, 60); b = cv2.ximgproc.guidedFilter(L, b, 10, 60)
    # dark hair carries no real colour: pull it toward neutral to remove blue/purple blotches
    dark = np.clip((70 - L.astype(np.float32)) / 40, 0, 1) * 0.85
    a = (a * (1 - dark) + 128 * dark).astype(np.uint8); b = (b * (1 - dark) + 128 * dark).astype(np.uint8)
    return cv2.cvtColor(cv2.merge([L, a, b]), cv2.COLOR_LAB2BGR)

X0, Y0, X1, Y1 = 96, 198, 264, 292; PAD = 12
cf = [clean(f) for f in aligned]

# ── 2. change mask = only pixels that move between gaze frames (eyes + brows)
acc = np.zeros((H, W), np.float32)
for f in cf: acc = np.maximum(acc, cv2.GaussianBlur(np.abs(f.astype(np.float32) - cf[0].astype(np.float32)).mean(2), (7, 7), 0))
chg = np.zeros((H, W), np.uint8); chg[Y0:Y1, X0:X1] = acc[Y0:Y1, X0:X1] > 12
chg = cv2.dilate(chg, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13)))
chg = cv2.morphologyEx(chg, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17)))

# ── 3. base body: temporal median (kills dither) → clean → SR
CROP_Y = 560
med = np.median(np.stack(aligned), axis=0).astype(np.uint8)
mlow = cv2.GaussianBlur(chg.astype(np.float32), (0, 0), 4)[..., None]
base_lr = (clean(med).astype(np.float32) * (1 - mlow) + cf[0].astype(np.float32) * mlow).astype(np.uint8)
t = time.time(); up = upscale(base_lr[:CROP_Y], P); print('base SR', round(time.time() - t, 1), 's', flush=True)

# background → alpha
lab = cv2.cvtColor(cv2.bilateralFilter(med, 9, 30, 9), cv2.COLOR_BGR2LAB).astype(np.float32)
bg = np.median(np.concatenate([lab[:20, :20].reshape(-1, 3), lab[:20, -20:].reshape(-1, 3)]), axis=0)
cand = (np.linalg.norm(lab - bg, axis=2) < 14).astype(np.uint8)
n, lbl = cv2.connectedComponents(cand)
border = set(np.unique(np.concatenate([lbl[0], lbl[:, 0], lbl[:, -1]]))) - {0}
bgm = np.isin(lbl, list(border)).astype(np.uint8); bgm[CROP_Y - 60:] = 0
bgm = cv2.morphologyEx(bgm, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
fg = cv2.resize((1 - bgm[:CROP_Y]).astype(np.float32), (up.shape[1], up.shape[0]), interpolation=cv2.INTER_LINEAR)
alpha = cv2.ximgproc.guidedFilter(up, (fg * 255).astype(np.uint8), 8, 80).astype(np.float32) / 255
alpha = np.clip((alpha - 0.2) / 0.6, 0, 1)
hh = up.shape[0]; fs0 = int(hh * 0.80); ramp = np.ones(hh, np.float32); ramp[fs0:] = np.linspace(1, 0, hh - fs0) ** 1.6
alpha *= ramp[:, None]
rgba = cv2.cvtColor(up, cv2.COLOR_BGR2RGBA); rgba[..., 3] = (alpha * 255).astype(np.uint8)
Image.fromarray(rgba).save(os.path.join(out, 'portrait.webp'), quality=95, method=6)

# ── 4. HD eye patches for every source frame
pw, ph = (X1 - X0) * S, (Y1 - Y0) * S
hd = {}
for i, f in enumerate(cf):
    p = f[Y0 - PAD:Y1 + PAD, X0 - PAD:X1 + PAD]
    hd[i] = upscale(p, P)[PAD * S:-PAD * S, PAD * S:-PAD * S].astype(np.float32)
print('patches SR done', flush=True)

m = cv2.resize(chg[Y0:Y1, X0:X1].astype(np.float32), (pw, ph), interpolation=cv2.INTER_LINEAR)
m = cv2.GaussianBlur(m, (0, 0), 12)
e = 16
m[:e] *= np.linspace(0, 1, e)[:, None]; m[-e:] *= np.linspace(1, 0, e)[:, None]
m[:, :e] *= np.linspace(0, 1, e)[None]; m[:, -e:] *= np.linspace(1, 0, e)[None]

# ── 5. in-between frames with bidirectional DIS optical flow
dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
gy, gx = np.mgrid[0:ph, 0:pw].astype(np.float32)
def tween(A, B, t):
    ga = cv2.cvtColor(A.astype(np.uint8), cv2.COLOR_BGR2GRAY); gb = cv2.cvtColor(B.astype(np.uint8), cv2.COLOR_BGR2GRAY)
    fab = dis.calc(ga, gb, None); fba = dis.calc(gb, ga, None)
    ia = cv2.remap(A, gx - t * fab[..., 0], gy - t * fab[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)
    ib = cv2.remap(B, gx - (1 - t) * fba[..., 0], gy - (1 - t) * fba[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)
    return ia * (1 - t) + ib * t

# axis keyframes: (source frame, magnitude along the axis) — labelled by eye from the clip
AXES = {
    'left':  [(0, 0), (2, .1), (3, .4), (7, .6), (4, .72), (5, .8), (29, 1)],
    'right': [(0, 0), (9, .12), (14, .66), (11, .76), (12, .84)],
    'up':    [(0, 0), (15, .66), (16, .8), (18, .92)],
    'down':  [(0, 0), (22, .32), (23, .66), (24, .78), (26, .86)],
}
STEP = 0.11
saved, axes_out, n = {}, {}, 0
def save(img):
    global n
    name = f'e{n:02d}.webp'; n += 1
    r = cv2.cvtColor(np.clip(img, 0, 255).astype(np.uint8), cv2.COLOR_BGR2RGBA); r[..., 3] = (m * 255).astype(np.uint8)
    Image.fromarray(r).save(os.path.join(out, 'eyes', name), quality=92, method=6)
    return name
center = save(hd[0])
for axis, keys in AXES.items():
    seq = [[0, center]]
    for (fa, ma), (fb, mb) in zip(keys, keys[1:]):
        k = int(np.ceil((mb - ma) / STEP))
        for j in range(1, k):
            t = j / k; seq.append([round(ma + (mb - ma) * t, 3), save(tween(hd[fa], hd[fb], t))])
        seq.append([mb, save(hd[fb])])
    axes_out[axis] = seq
    print(axis, len(seq), 'frames', flush=True)

meta = {'eyes': {'left': X0 * S / up.shape[1], 'top': Y0 * S / up.shape[0], 'width': pw / up.shape[1], 'height': ph / up.shape[0]},
        'size': [up.shape[1], up.shape[0]], 'axes': axes_out}
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'))
print(json.dumps(meta['eyes']), n, 'eye frames')

# ── 6. data file for the page (works from file:// too)
js_path = os.path.join(os.path.dirname(os.path.abspath(out)), 'js', 'eye-data.js')
with open(js_path, 'w') as fh:
    fh.write('// Generated by tools/build_assets.py - eye frames per gaze axis: [magnitude, file]\n')
    fh.write('window.EYE_DATA = ' + json.dumps(meta) + ';\n')
