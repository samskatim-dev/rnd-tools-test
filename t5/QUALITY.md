# T5 / SZOW render stack (12 techniques)

Same OSM/DEM pipeline (`public/t5/*.json`) and 220 m chunk system. Everything below is in `t5/`:
`main.js` (scene, presets, streaming, shadows, composer), `env.js` (day-night + weather + sky + rain),
`quality.js` (shader injections, skin material, pool), `pbr.js` + `pbr2.js` (procedural maps), `chars.js` (zombies, cars, grass/rocks, AO blobs).

## The 12 techniques and where each is wired

| # | Technique | Implementation |
|---|-----------|----------------|
| 1 | Procedural noise | fbm value-noise in the shared shader (world space, 1–3 octaves by preset) breaking tiling on buildings/roads; terrain gets two-scale mottling + dry-patch mask; grass tufts and rocks are placed with a noise mask on open ground |
| 2 | Normal mapping | Atlas normal map derived from the colour atlas at init (`makePBRAtlas`), plus a procedural ground normal map (`makeGroundMaps`); toggled off on Low |
| 3 | Roughness mapping | Packed ORM (G) from the atlas: glass 0.07, stone ~0.9, asphalt puddles 0.14; weather wetness uniform lowers rough surfaces' roughness and darkens them (rain); terrain ORM generated procedurally |
| 4 | Ambient occlusion | ORM (R) cavity AO with `uv1` on buildings/terrain; soft contact-AO blobs under characters, zombies and parked cars; GTAO screen-space pass at Ultra (half-res), baked AO + blobs on lower tiers |
| 5 | Soft directional shadows | `PCFSoftShadowMap`, sun/moon shadow frustum (~62–150 m) follows the player, map re-rendered only when the sun moves or the player leaves the frustum; map size 512/1024/2048/4096 by preset; `shadow.intensity` driven by weather/time |
| 6 | Subsurface scattering | Wrap + back-scatter term on the character/zombie skin material (`makeCharMaterial`), driven by sun direction and colour; subtle wrap also on terrain |
| 7 | Planar reflections | Fountain pool `Reflector`: resolution 128/256/512 px and refresh cadence 6/3/2 frames by preset; Low uses a low-roughness fallback water plane (no extra pass) |
| 8 | Water caustics | Procedural tileable caustic texture as additive overlay on the pool, scrolled faster in rain, dimmed with sun height |
| 9 | Fresnel rim lighting | Screen-space fresnel rim in the shared material; 2.4× stronger on characters/zombies and tinted cool at night, warm at day |
| 10 | Heavy fog, variable density | `FogExp2` density from time+weather (clear/haze/fog/rain); shader modulates density by ground height and world noise (mist banks in low areas); fog colour follows sky horizon |
| 11 | Emissive bloom | Lit windows + shop signs merged into one HDR vertex-colour mesh; High/Ultra add `UnrealBloomPass` (half / 0.75 res) through an ACES `OutputPass` composer; Low/Medium use additive halo sprites instead |
| 12 | ACES tone mapping | `ACESFilmicToneMapping`, exposure driven by the day-night palette (and by `OutputPass` when the composer is active) |

## Day-night + weather
`env.js` holds a 24 h palette (night → dawn → day → golden → sunset → dusk), the sun arc, moon direction and 4 weather states
(clear / haze / fog / rain) that blend smoothly. Weather changes sun/hemi intensity, exposure, fog density & colour,
wetness (roughness + puddles), rain particles (near-player `Points`), shadow intensity, bloom strength, caustics speed and halo strength.
API: `app.setTime(hour)`, `app.setWeather(name)`, `app.setQuality(name)`; URL: `?t=22&weather=rain&q=ultra&adaptive=0`.

## Quality presets (Low / Medium / High / Ultra)
| | Low | Medium | High | Ultra |
|---|---|---|---|---|
| Pixel ratio cap | 1.0 | 1.25 | 1.5 | 2.0 |
| Shadow map / extent | 512 / 62 m (near only casts) | 1024 / 82 m | 2048 / 110 m | 4096 / 150 m |
| Normal + AO maps | off (AO intensity 0) | on | on | on |
| Reflections | fallback water | Reflector 128 px / 6 f | 256 px / 3 f | 512 px / 2 f |
| Bloom | halo sprites | halo sprites | UnrealBloom 0.5× | UnrealBloom 0.75× |
| Ambient occlusion | baked | baked | baked | baked + GTAO 0.5× |
| Noise octaves | 1 | 2 | 2 | 3 |
| Rain particles | 350 | 700 | 1000 | 1200 |
| Grass / rocks | 35% / 45% | 65% / 70% | 100% | 100% |
| LOD distance / stream radius | 130 m / 250 m | 175 m / 400 m | 210 m / 560 m | 240 m / all |
| Adaptive resolution | yes (0.62–1) | yes | yes | off |

Default: Medium on phones, High on desktop. Adaptive resolution steps the pixel ratio down when the EMA frame time exceeds 34 ms and back up under 20 ms (unless `adaptive=0`).

## Draw-call / streaming budget
- Chunks: 2 meshes per chunk (near / far LOD), distance streaming + frustum test, both hidden outside the stream radius.
- Props: one `InstancedMesh` per prop type.
- Cast: player 1 mesh, 24 zombies = 1 instanced mesh + 1 AO blob mesh, 6 cars = 1 instanced mesh + 1 AO blob mesh, grass 1, rocks 1.
- Emissive windows/signs: 1 merged mesh. Rain: 1 `Points`. Water: basin + reflector + caustics (+ fallback plane hidden on planar tiers).
- Post chain only at High/Ultra: RenderPass → (GTAO at Ultra) → UnrealBloom → OutputPass.

## Measured results
See `shots/report-t5.json` (avg / p50 / p95 frame ms, heap MB, draw calls, triangles per preset and per weather state, desktop + mobile viewport).
Headless CI uses SwiftShader (CPU rasteriser) — numbers are relative across presets, not phone GPU FPS.
