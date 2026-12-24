# Runtime asset provenance

The AGPL covers the simulator and its Stellarium Web Engine fork. The assets below keep their own terms. Review the exact source inputs when replacing or adding an asset.

| Shipped files | Source and terms |
| --- | --- |
| `engine/src/algos/skyglow-data.h` in the WebAssembly engine | [Scattered lamp profiles](docs/artificial-skyglow.md) calculated from CIE 2018 [discharge illuminants](https://doi.org/10.25039/CIE.DS.f6rvvnev) and [LED illuminants](https://doi.org/10.25039/CIE.DS.vgssnyfg), International Commission on Illumination, Vienna. |
| `engine/src/algos/airglow-data.h` in the WebAssembly engine | Spectrally integrated and transported [airglow profiles](docs/airglow.md) adapted from [PALACE v1.0](https://doi.org/10.5281/zenodo.14064023) by Stefan Noll, Carsten Schmidt, Patrick Hannawald, Wolfgang Kausch and Stefan Kimeswenger (2024), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). |
| `site/skydata/stars.bin` | Credit: ESA. [Hipparcos](https://www.cosmos.esa.int/web/hipparcos/catalogues), ESA SP-1200, 1997, via [HEASARC](https://heasarc.gsfc.nasa.gov/w3browse/all/hipparcos.html). Numeric bright-star selection, field conversion, indexed catalog adapted 20 December 2026 under [CC BY-NC 3.0 IGO](https://creativecommons.org/licenses/by-nc/3.0/igo/). The viewer uses B−V 1.78 for Betelgeuse from [Neuhäuser et al., Table 2](https://doi.org/10.1093/mnras/stac1969). [Reproduction](#catalog-build). |
| `site/skydata/galaxy.bin` and `site/skydata/galactic-light.bin` | Default Milky Way and [Galactic illumination](docs/galactic-light.md). Calculated from ESA/Gaia/DPAC DR3 measurements and Hipparcos via HEASARC. [ESA archive terms](https://www.cosmos.esa.int/web/esdc/terms-and-conditions) · [Gaia data license](https://www.cosmos.esa.int/web/gaia-users/license) · [CC BY-NC 3.0 IGO](https://creativecommons.org/licenses/by-nc/3.0/igo/). |
| `site/skydata/surveys/milkyway*` | Dithered fallback and five-level contour view. `tools/prepare-sky.py` adapts Stellarium’s tiles of the full-sky panorama by Axel Mellinger, University of Potsdam. [Stellarium v0.18.3 graphics notices, §4.6](https://github.com/Stellarium/stellarium/blob/v0.18.3/CREDITS.md#L311-L317) permit modifying and redistributing the credited image. |
| `site/skydata/surveys/sso/moon` | Oleg Pluton (Helleformer), from NASA public-domain data. Web Engine’s HiPS tiles of 12 February 2019 are copied unchanged. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), as recorded in the tiles' [properties](site/skydata/surveys/sso/moon/properties). |
| `site/skydata/skycultures/western` | [Stellarium Modern](https://github.com/Stellarium/stellarium/blob/d6d1471658a888a8d1bdc7417a0b827085f58252/skycultures/modern/description.md#L125-L129), Stellarium team. Names, star pairs and B1875 parallels adapted for guide display and selection. [Attribution and changes](site/skydata/skycultures/western/description.md), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). |
| `site/skydata/landscapes/high-tatras` | Ľubomír Hambálek, [Stará Lesná meadow](https://github.com/Stellarium/stellarium-data/releases/download/landscapes/stara_lesna.zip). The archive names CC BY 4.0 in info.json and readme.txt, and CC BY-SA 4.0 in the English description and badge. The adapted tiles, preview, surface map, profile and mask use [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The HiPS tiles were reprojected and the thumbnail cropped. `tools/prepare-landscape.py` takes `--rotation 270` for this source. |
| `site/skydata/landscapes/atlantic-cliffs` | Johan, [Ponta da Piedade](site/skydata/landscapes/atlantic-cliffs/source.zip), under [GPL v2 or later](site/skydata/landscapes/atlantic-cliffs/GPL-2.0.txt). 10 December 2026 — reprojected, cropped the preview and applied `--opaque-alpha 248` to solid terrain. 19 December 2026 — generated the surface map and terrain profiles. |
| `site/skydata/landscapes/guereins` | Fabien Chéreau and Stellarium. [Stellarium v0.18.3](https://github.com/Stellarium/stellarium/tree/v0.18.3/landscapes/guereins), [GPL v2 or later](site/skydata/landscapes/atlantic-cliffs/GPL-2.0.txt). Reprojected the [original panels](site/skydata/landscapes/guereins/source.zip) and generated tiles, preview, material map and terrain geometry on 20 December 2026. |
| `site/skydata/world-land.json`, `places.json` | Public-domain [Natural Earth data](https://www.naturalearthdata.com/about/terms-of-use/). The city index is from v5.1.2 and rebuilt by `tools/prepare-places.py`. |
| `engine/data/font/NotoSans-*.ttf` | [Noto Sans 2.001](https://github.com/notofonts/noto-fonts/tree/b7086582d72f537474b61285a81e0d30a250bcfa/hinted/NotoSans), Regular and Bold subsets embedded in the engine. Google Inc. © 2019, [SIL OFL 1.1](engine/data/font/OFL). The [upstream script](engine/tools/make-fonts.py) uses pyftsubset without hinting. |
| `site/fonts/NotoSansSC-sky.ttf` | Noto Sans SC subset, with its [SIL Open Font License](site/fonts/NotoSansSC-OFL.txt). [Chinese names](site/sky/constellation-names.js) are simplified [Wikidata labels](https://www.wikidata.org/wiki/Wikidata:Licensing), CC0. Match Q8928 instances by Latin name (including Maior and Boötes), plus Q10584 and Q8849. |
| `site/icons/meteor-shower*` | Meteor Shower Simulator app mark. |
| `site/entry/wordmarks.svg` (embedded in `index.html`) | Outlined lettering from [Oswald 4.103](https://github.com/google/fonts/blob/main/ofl/oswald/OFL.txt) (uppercase, weight 535, 0.020 em tracking) and [ZCOOL QingKe HuangYou 1.000](https://github.com/google/fonts/blob/main/ofl/zcoolqingkehuangyou/OFL.txt) (regular, 0.070 em tracking, HarfBuzz grade −0.014 em with the original glyph centers preserved). Both typefaces use the SIL Open Font License 1.1. Only the finished SVG artwork ships here. |

The checked-in map outline and font subset are build inputs. Their one-off generation steps are outside the current repository. The browser's [Science and credits](site/credits.html) page includes the scientific and visual sources.

Original font SHA-256 values for the outlined wordmarks are `5b38c246e255a12f5712d640d56bcced0472466fc68983d2d0410ec0457c2817` (Oswald) and `54f0c0df4308cd74cd0f2fd3494ae054dbc4a1fd6fa7d71f4807eb4cdd8b4136` (ZCOOL).

To regenerate Guéreins, use the included panels with [the converter](tools/prepare-landscape.py). These commands require FFmpeg, NumPy, SciPy and WebP tools. The converter levels the nine panels, matches their exposure and reduces colour noise before sampling. The second command regenerates materials and masks for all panoramas. Keep the source archives available in the release.

```sh
python3 tools/prepare-landscape.py --guereins site/skydata/landscapes/guereins/source.zip site/skydata/landscapes/guereins
python3 tools/prepare-surfaces.py
```

## Catalog build

The viewer works offline with the checked-in packs. To reconstruct the numeric EPHE tiles and Western index from the original data, use Astropy and astropy-healpix with the pinned [HEASARC table](https://heasarc.gsfc.nasa.gov/FTP/heasarc/dbase/tdat_files/heasarc_hipparcos.tdat.gz) and [Modern JSON](https://raw.githubusercontent.com/Stellarium/stellarium/d6d1471658a888a8d1bdc7417a0b827085f58252/skycultures/modern/index.json). [The importer](tools/prepare-catalogs.py) verifies the SHA-256 of each input before writing. Keep downloads outside the public tree. The maintained properties and attribution files sit beside the generated source packs.

```sh
python3 tools/prepare-catalogs.py /path/to/heasarc_hipparcos.tdat.gz /path/to/index.json
python3 tools/prepare-sky.py
python3 tools/package-site.py --stamp
python3 -B tools/check.py
```

Select V ≤ 7.00 with HIP, HD, coordinates and parallax. Preserve the original catalog epoch, zero proper motions, zero B−V for 11 missing values and the binary32 precision of each displayed field. The 12 root tiles contain up to 1,024 stars each by brightness, with ties resolved by HD then HIP. Store remaining stars in order-one nested HEALPix tiles. The Modern importer exports only the Latin label, IAU code, line endpoints and parallels used for guide selection. [The catalog tests](tools/check.py) verify the star references, label coverage, 392 shared boundaries and complete meridian coverage.

The packer applies the [photometry correction](tools/star_catalog.py) and combines the 15,527 stars in one separately loaded indexed file. The HIP2 header precedes a zlib stream containing 60 little-endian tile counts and byte-shuffled records in magnitude order per tile. The runtime retains HIP, V, RA, declination, parallax and B−V. The two Galactic fields and each landscape’s `coverage.bin` are also independently distributed data. Each profile and mask is derived from the same level-zero image alpha by [the surface generator](tools/prepare-surfaces.py) and follows the associated image terms. No catalog download or data generation runs on the client.

## Software and runtime notices

The [shared index](site/entry/notices.html) associates each component with its license documents. [Maintenance and publication checks](CONTRIBUTING.md#maintaining-third-party-notices) describe how to update them.

- The pinned [Stellarium Web Engine](engine/FORK.md) provides the engine, libraries and upstream headers. See [decoder sources](#decoder-sources) for the two updated dependencies. Keep [inih r53](https://github.com/benhoyt/inih/tree/r53) LICENSE.txt beside the source.
- [Notice snapshots](notices/) preserve the license blocks in erfa.h, json.c, json-builder.c, nanovg.c, fontstash.h, the three stb headers (MIT option) and the three uthash headers. The [UTF-8 decoder](https://bjoern.hoehrmann.de/utf-8/decoder/dfa/) within Fontstash has an additional notice. [Moon98 from ERFA v2.0.1](https://github.com/liberfa/erfa/blob/v2.0.1/src/moon98.c) uses the fork’s combined ERFA header. Its source retains the 2023 terms.
- See the [GPL v3 record](site/entry/notices.html#gpl3) for the HEALPix indexing code, Stellarium star color table and Earth shadow PNG, and the [scientific notices](site/entry/notices.html#science) for ΔT Table S15, CC BY 4.0. The Sun is procedural.
- The [Emscripten 4.0.22 SDK](https://github.com/emscripten-core/emscripten/tree/4.0.22) supplies LICENSE (MIT option) and runtime credits for the loader and three WASM modules. From its system/lib directory retain libc/musl/COPYRIGHT, the file notices for TRE regex, qsort, Sun and Arm math, and compiler-rt LICENSE.TXT and CREDITS.TXT. The engine uses dlmalloc and the panorama decoder uses emmalloc. The flight solver links math routines.

## Milky Way data

The [offline build](docs/galactic-light.md#rebuilding-the-inputs) aggregates direct Gaia DR3 queries to order 8, estimates Johnson B and V flux and adds unmatched bright Hipparcos stars. It masks separately rendered stars in the direct display, estimates the underlying light from nearby cells, adds an approximate diffuse component and enhances dark lanes. The independent illumination field includes the full stellar flux once.

The European Space Agency’s [Gaia mission](https://doi.org/10.1051/0004-6361/201629272) supplied the observations for [Gaia DR3](https://doi.org/10.1051/0004-6361/202243940). The [Data Processing and Analysis Consortium](https://www.cosmos.esa.int/web/gaia/dpac/consortium) processed them with funding from national institutions, particularly those participating in the Gaia Multilateral Agreement. See [Gaia DR3 credit instructions](https://gea.esac.esa.int/archive/documentation/GDR3/Miscellaneous/sec_credit_and_citation_instructions/).

Retain the ESA attribution, the changes and the [archive conditions](https://www.cosmos.esa.int/web/esdc/terms-and-conditions) with the data. These files are provided for noncommercial use. The code and the astronomical datasets have separate terms.

## Meteor color data

[The spectral basis](site/meteor/spectral-basis.js) contains spectral weights and extinction coefficients. [The generator](tools/prepare-extinction.py) uses CIE 2019, *Colour-matching functions of CIE 1931 standard colorimetric observer*, International Commission on Illumination, Vienna, [DOI 10.25039/CIE.DS.xvudnb9b](https://doi.org/10.25039/CIE.DS.xvudnb9b), [CIE scotopic luminous efficiency](https://doi.org/10.25039/CIE.DS.gr6w4b5g) and [SCIAMACHY v4.1 ozone absorption cross sections](https://www.iup.uni-bremen.de/UVSAT/data/xsection/) from the University of Bremen, interpolated at 223 K across wavelength ([data file](https://www.iup.uni-bremen.de/UVSAT_material/data/xsections/SCIA_O3_Temp_cross-section_V4.1.DAT)). The neutral line ratios are fitted to [Vojáček et al. (2015), Catalogue of representative meteor spectra](https://doi.org/10.1051/0004-6361/201425047). The meteor data are credited to [CDS/VizieR J/A+A/580/A67](https://doi.org/10.26093/cds/vizier.35800067). All four CIE datasets, including the lamp spectra, carry [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). See the [citations and adaptations](site/entry/notices.html#science). The original CIE and catalogue files stay outside the application.

The generated spectral weights carry CC BY-SA 4.0. The numerical models use derived quantities such as relative optical depth at selected wavelengths, integrated source responses and line ratios. [Lunar colours](docs/moonlight.md) and [zodiacal radiance](docs/zodiacal-light.md) use fitted functions. Ship the functions and the generated results. Keep external source tables, individual catalogue records used for fitting and private working files out of release archives.

## Decoder sources

The 24 December 2026 update keeps unmodified upstream files in [engine/ext_src](engine/ext_src/). The [build script](tools/build-engine.py) compiles the same scalar WebP decoder objects into the engine and panorama worker. Only the engine uses zlib.

| Archive | SHA-256 | Files to preserve |
| --- | --- | --- |
| [libwebp 1.6.0](https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-1.6.0.tar.gz) | `e4ab7009bf0629fd11982d4c2aa83964cf244cffba7347ecd39019a9e38c4564` | `WEBP_DECODER_SOURCES`, headers, COPYING, PATENTS and AUTHORS |
| [zlib 1.4](https://github.com/madler/zlib/releases/download/v1.4/zlib-1.4.tar.gz) | `02dd159783677a749c04adbdd02b55b8a2bcc7e054f51b76b549199a916ad584` | adler32, crc32, inffast, inflate, inftrees, uncompr, zutil, headers and LICENSE |

For an update, trace the local headers with `emcc -MM` using the selected translation units and build flags in the unpacked release. Retain the original directory layout. Check the decoded RGBA bytes of all WebP inputs, including material alpha, and verify the star catalog after rebuilding both consumers.

## Before public distribution

- Preserve the separate software, image and data terms. This complete viewer is for noncommercial distribution. Avoid a blanket open-source license statement for the data.
- Confirm the project’s authority to publish its own code, original mark and artwork. Review the public tree, history, tags and release archives for private records and superseded inputs. Use a fresh source snapshot for the initial public release.
- Follow [the release checks](CONTRIBUTING.md#maintaining-third-party-notices). Pin the real public commit in the site build and verify anonymous access to the corresponding sources and all notices before deployment.
