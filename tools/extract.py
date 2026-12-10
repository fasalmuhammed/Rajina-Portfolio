import cv2, sys, os
src, out = sys.argv[1], sys.argv[2]
cap = cv2.VideoCapture(src)
print("fps", cap.get(cv2.CAP_PROP_FPS), "count", cap.get(cv2.CAP_PROP_FRAME_COUNT), "w", cap.get(3), "h", cap.get(4))
i=0
while True:
    ok, f = cap.read()
    if not ok: break
    cv2.imwrite(os.path.join(out, f"f{i:03d}.png"), f); i+=1
print("frames", i)
