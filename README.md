# rnd-tools-test — اختبار ٣ أدوات (عالم + شخصيات) لـthree.js

ثلاث صفحات اختبار معزولة، كلها على GitHub Actions + Pages. لكل صفحة: تشغيل/إيقاف، قياس FPS/ms، وفحص ذرّي يكتب النتائج في `shots/report.json` مع لقطات.

| # | الأداة | الصفحة | الملفات |
|---|--------|--------|---------|
| T1 | PabloMesquida/three-procedural-locomotion (v0.12.0) | `t1/` | `t1/main.js` |
| T2 | Fennec-hub/three-wfc + IceCreamYou/THREE.Terrain + Auburn/FastNoiseLite (fastnoise-lite) | `t2/` | `t2/main.js` |
| T3 | Ajian-Motion/ajian-motion (٢٠٠ حركة JSON + BVH) | `t3/` | `t3/main.js` |

## كيف تشتغل
- `scripts/prepare-deps.mjs`: يستنسخ الأدوات الثلاث من GitHub (three-procedural-locomotion يُبنى من المصدر لأنه غير منشور على npm)، ينسخ `human_mix_propio.glb`، حركات Ajian و`rig.json`، ويكتب `deps.generated.json`.
- `vite build`: يبني ٤ صفحات (فهرس + t1 + t2 + t3).
- `scripts/test.mjs`: Chromium headless (SwiftShader) يفتح كل صفحة، يشغّل/يوقف، يأخذ لقطات، ويقيس: ms/شخصية، زمن WFC ونجاحه، تحميل الـ٢٠٠ حركة.
- النشر على GitHub Pages من `dist/`.

ملاحظة: FPS في الفحص الهيدلس هو رسم برمجي (SwiftShader) — رقم CPU (ms) هو المهم؛ الـFPS الحقيقي يُقاس على جهاز فيه GPU.

## نتائج آخر تشغيل
`shots/report.json` + اللقطات `shots/t1-*.png`، `t2-*.png`، `t3-*.png`.
