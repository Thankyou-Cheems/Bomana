# Loadout tier icons

The calculator uses War Thunder's in-game loadout icons. Gaijin owns the
artwork. Bomana's MIT license covers the project code and grants no rights
to these images.

Reference: local client 2.59.0.28, `ui/atlases.vromfs.bin`, SHA-256
`d95ac53e00c5299a3e1a3adf30d1490903ccd95fc91e6f9f00bbf21268d9e6b0`.
Only icons referenced by the calculator are included. The extracted AVIF files
stay in the ignored local research directory. Every WebP preserves the complete
native canvas (389 at 100×100, two at 128×128) and alpha channel exactly. The compressor chooses the
smallest of the original lossless encoding, optimized lossless encoding with
irrelevant RGB under zero alpha cleared, and quality-92 WebP. The latter is
allowed only when mean RGB error on alpha > 127 pixels is at most 3/255;
complex icons that exceed that threshold remain lossless.

The 2.59 reference fixed/custom set contained 391 icons: 3,729,120 bytes as lossless WebP,
3,021,462 bytes after compression (19.0% smaller). Images are lazy loaded;
opening the calculator does not download all icons or custom-rule data.

Maintainers can reproduce the compression check in the maintenance checkout
with a local `gameuiskin` directory. The public tree omits the research tool
and local game files.

```text
uv run --with pillow==11.3.0 tools/research/prepare_loadout_icons.py <gameuiskin-directory>
```

Each image describes a whole tier, not one projectile. Do not multiply it by
ammunition count, recolor it, trim its transparent margins or stretch its aspect
ratio. Multiple weapons sharing a native tier retain the first tier image and
contribute to the combined tooltip, as in `getPredefinedTiers`.

A vector tracing experiment was rejected because it introduced gradient and
edge artifacts while greatly increasing the payload.

## 2.61 additions (2026-11-12)

27 additional native icons come from canonical WTdatamine commit
`767c72fc466cceabc712767201af03ac343c3458`, version 2.61.0.12,
`atlases.vromfs.bin_u/gameuiskin/*.png`. The same compressor was applied
only to these additions; all dimensions and alpha bytes were verified unchanged.
This update brought the catalog to 418 images. The source-referenced
`guided_bomb_middle_laser_maws_ltc_pod_group` has no image in that complete
source atlas; the UI explicitly presents it as unknown, not substitute artwork.

The 2.61 audit stays with the source research. This directory contained
436 WebP files on 2026-12-26, including additions after that audit.
