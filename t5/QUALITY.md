# T5 render quality layers (12)

Same OSM/DEM data (`public/t5/*.json`), same 220 m chunks and LOD (near/far) — only rendering changed.

| # | Layer | How it is done |
|---|-------|----------------|
| 1 | Procedural noise | GLSL value-noise grain in the shared material (world-space, breaks tiling) + roughness modulation |
| 2 | Normal map | Generated in code at init from the colour atlas (Sobel on luminance/alpha) — `makePBRAtlas()` |
| 3 | Roughness map | Generated in code, packed in ORM (G): glass 0.07, stone ~0.9, wet asphalt puddles drop to 0.14 |
| 4 | Ambient occlusion | Packed ORM (R): cavity term from local height contrast; `aoMap` with `uv1` |
| 5 | Soft shadows | `PCFSoftShadowMap`, low warm sun, 2048 (desktop) / 1024 (mobile), rendered once (static scene), frustum covers the full map |
| 6 | Subsurface scattering | Cheap wrap-diffuse term (warm `uSSS`) approximating light bleed in stone/plaster |
| 7 | Planar reflection | Fountain pool water = `Reflector` 256 px, refreshed every 3rd frame |
| 8 | Water caustics | Procedural tileable caustic texture, additive overlay animated by UV offset |
| 9 | Fresnel rim | Screen-space fresnel rim in the material (`uRimColor/uRimStrength`) |
| 10 | Dense fog | `FogExp2` density 0.00115, warm haze colour matched to the sunset sky |
| 11 | Emissive glow | Lit windows + shop signs merged into one mesh (1 draw call, vertex-colour HDR), glowing lamp heads + additive halos, lantern + point light at the pool |
| 12 | ACES tonemapping | `ACESFilmicToneMapping`, exposure 1.08 |

Gold hour lighting: sun 2.9 warm (elevation ~28°), hemisphere 0.72, cool fill 0.5.
Performance guard: LOD unchanged, instancing kept, extra draw calls ≈ +6, glow is 1 merged mesh, shadow map rendered once.
