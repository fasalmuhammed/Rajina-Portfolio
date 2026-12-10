"""Real-ESRGAN realesr-animevideov3 (SRVGGNetCompact) in pure NumPy.
Weights are read from the official .pth with a restricted unpickler (tensors only)."""
import zipfile, pickle, numpy as np, sys, os, cv2, time
from collections import OrderedDict

DT = {'FloatStorage': np.float32, 'HalfStorage': np.float16}

def load_pth(path):
    z = zipfile.ZipFile(path); root = z.namelist()[0].split('/')[0]
    class Storage:
        def __init__(s, kind, key): s.kind, s.key = kind, key
    def rebuild(storage, offset, size, stride, *a):
        buf = np.frombuffer(z.read(f'{root}/data/{storage.key}'), DT[storage.kind])
        n = int(np.prod(size)) if size else 1
        return np.lib.stride_tricks.as_strided(buf[offset:], shape=size,
               strides=[s * buf.itemsize for s in stride]).astype(np.float32).copy() if size else buf[offset:offset+1].astype(np.float32)
    class U(pickle.Unpickler):
        def find_class(s, mod, name):
            if mod == 'torch._utils' and name == '_rebuild_tensor_v2': return rebuild
            if mod == 'collections' and name == 'OrderedDict': return OrderedDict
            if mod == 'torch' and name in DT: return name
            raise pickle.UnpicklingError(f'blocked {mod}.{name}')
        def persistent_load(s, pid):
            _, kind, key, loc, n = pid
            return Storage(kind, key)
    d = U(z.open(f'{root}/data.pkl')).load()
    return d.get('params', d)

def conv3(x, w, b):
    # x: C,H,W ; w: O,C,3,3
    C, H, W = x.shape; O = w.shape[0]
    xp = np.pad(x, ((0, 0), (1, 1), (1, 1)), mode='edge')
    out = np.empty((O, H * W), np.float32); out[:] = b[:, None]
    for dy in range(3):
        for dx in range(3):
            out += w[:, :, dy, dx] @ np.ascontiguousarray(xp[:, dy:dy + H, dx:dx + W]).reshape(C, -1)
    return out.reshape(O, H, W)

def prelu(x, a): return np.where(x > 0, x, x * a[:, None, None])

def upscale(img_bgr, P, tile=200, pad=20):
    rgb = img_bgr[..., ::-1].astype(np.float32) / 255
    H, W = rgb.shape[:2]; out = np.zeros((H * 4, W * 4, 3), np.float32)
    keys = sorted({int(k.split('.')[1]) for k in P}, key=int)
    for y0 in range(0, H, tile):
        for x0 in range(0, W, tile):
            y1, x1 = min(H, y0 + tile), min(W, x0 + tile)
            ya, xa, yb, xb = max(0, y0 - pad), max(0, x0 - pad), min(H, y1 + pad), min(W, x1 + pad)
            x = rgb[ya:yb, xa:xb].transpose(2, 0, 1).copy(); inp = x
            for k in keys:
                if f'body.{k}.bias' in P: x = conv3(x, P[f'body.{k}.weight'], P[f'body.{k}.bias'])
                else: x = prelu(x, P[f'body.{k}.weight'])
            c, h, w = x.shape  # pixel shuffle r=4
            x = x.reshape(3, 4, 4, h, w).transpose(0, 3, 1, 4, 2).reshape(3, h * 4, w * 4)
            x += np.repeat(np.repeat(inp, 4, 1), 4, 2)
            x = x.transpose(1, 2, 0)
            out[y0*4:y1*4, x0*4:x1*4] = x[(y0-ya)*4:(y0-ya)*4+(y1-y0)*4, (x0-xa)*4:(x0-xa)*4+(x1-x0)*4]
    return (np.clip(out, 0, 1)[..., ::-1] * 255).round().astype(np.uint8)

if __name__ == '__main__':
    P = load_pth(sys.argv[1]); src, dst = sys.argv[2], sys.argv[3]
    os.makedirs(dst, exist_ok=True)
    files = sorted(f for f in os.listdir(src) if f.endswith('.png'))
    if len(sys.argv) > 4: files = files[:int(sys.argv[4])]
    for f in files:
        t = time.time(); cv2.imwrite(os.path.join(dst, f), upscale(cv2.imread(os.path.join(src, f)), P)); print(f, round(time.time() - t, 1), 's', flush=True)
