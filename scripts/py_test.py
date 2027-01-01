"""Python side of the SZOW lab: rembg (background removal, CPU/onnxruntime) and Real-ESRGAN (x4 upscale, CPU).
Writes shots/py-report.json. Never exits non-zero: a failing tool is reported as ok:false with its reason.
Run from the repo root after the node tests (uses shots/t1-idle.png as the test image).
"""
import json
import os
import sys
import time
import traceback

os.makedirs("shots", exist_ok=True)
report = {"ranAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "python": sys.version.split()[0], "tests": {}}

src = "shots/t1-idle.png"
if not os.path.exists(src):
    cands = [f for f in sorted(os.listdir("shots")) if f.endswith(".png") and not f.startswith("py-")]
    if cands:
        src = os.path.join("shots", cands[0])
report["subject"] = src


def save():
    with open("shots/py-report.json", "w") as f:
        json.dump(report, f, indent=2)


try:
    from PIL import Image
    t0 = time.time()
    import rembg
    from rembg import remove, new_session

    ver = getattr(rembg, "__version__", "?")
    t1 = time.time()
    sess = new_session("u2netp")
    model_ms = int((time.time() - t1) * 1000)
    img = Image.open(src).convert("RGB")
    w, h = img.size
    if max(w, h) > 640:
        k = 640 / max(w, h)
        img = img.resize((int(w * k), int(h * k)))
    t2 = time.time()
    out = remove(img, session=sess)
    infer_ms = int((time.time() - t2) * 1000)
    out.save("shots/py-rembg.png")
    report["tests"]["rembg"] = {
        "ok": True,
        "version": ver,
        "model": "u2netp",
        "modelLoadMs": model_ms,
        "inferMs": infer_ms,
        "inSize": [img.size[0], img.size[1]],
        "outMode": out.mode,
        "outBytes": os.path.getsize("shots/py-rembg.png"),
    }
except Exception:
    report["tests"]["rembg"] = {"ok": False, "reason": traceback.format_exc()[-900:]}
save()

try:
    import numpy as np
    import torch
    import torchvision
    import torchvision.transforms.functional as _tf

    sys.modules.setdefault("torchvision.transforms.functional_tensor", _tf)

    from basicsr.archs.rrdbnet_arch import RRDBNet
    from realesrgan import RealESRGANer

    report["tests"]["esrgan"] = {
        "torch": torch.__version__,
        "torchvision": torchvision.__version__,
        "cudaAvailable": torch.cuda.is_available(),
        "threads": torch.get_num_threads(),
    }

    weights = "RealESRGAN_x4plus.pth"
    if not os.path.exists(weights):
        import urllib.request

        url = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth"
        t0 = time.time()
        urllib.request.urlretrieve(url, weights)
        report["tests"]["esrgan"]["weightsDownloadMs"] = int((time.time() - t0) * 1000)
    report["tests"]["esrgan"]["weightsBytes"] = os.path.getsize(weights)

    model = RRDBNet(num_in_ch=3, num_out_ch=3, num_feat=64, num_block=23, num_grow_ch=32, scale=4)
    upsampler = RealESRGANer(scale=4, model_path=weights, model=model, tile=0, pre_pad=0, half=False, device=torch.device("cpu"))

    img = Image.open(src).convert("RGB")
    crop = img.crop((0, 0, min(96, img.size[0]), min(96, img.size[1])))
    arr = np.array(crop)
    t0 = time.time()
    out, _ = upsampler.enhance(arr, outscale=4)
    dt = time.time() - t0
    Image.fromarray(out).save("shots/py-esrgan.png")
    px = crop.size[0] * crop.size[1]
    mega = 1e6 / max(1, px)
    report["tests"]["esrgan"].update(
        {
            "ok": True,
            "inSize": [crop.size[0], crop.size[1]],
            "outSize": [out.shape[1], out.shape[0]],
            "ms": int(dt * 1000),
            "estSecPerMP": round(dt * mega, 1),
            "outBytes": os.path.getsize("shots/py-esrgan.png"),
        }
    )
except Exception:
    es = report["tests"].get("esrgan") or {}
    es.update({"ok": False, "reason": traceback.format_exc()[-900:]})
    report["tests"]["esrgan"] = es
save()
print(json.dumps(report)[:2000])
