# SportSpace 0.30 reproducibility

Run `node tools/research-site-data-v030.cjs` in this folder to regenerate the displayed research dataset byte-for-byte from the three included v0.25 scientific outputs. Node standard library only; no network or new dependencies.

For independent reconstruction of the scientific calculations, extract `research/SportSpace_ICSIE_2026_submission.zip` into a separate directory and follow its REPRODUCIBILITY.md.

## Verify and regenerate this package yourself

Requires Node 18 or newer; no npm packages, no build step.

```
node tools/public-release-validate-v030.cjs                 # every file against release-manifest.json (SHA-256)
node tools/public-release-validate-v030.cjs --live          # the same hashes on https://3esign.github.io/sportspace-pilot/
node tools/public-release-validate-v030.cjs --regenerate    # rebuild research outputs in a temporary copy and compare bytes
```

`--regenerate` uses only public inputs. It rebuilds the displayed research dataset from the three included v0.25 outputs, the environmental analysis from the raw CAMS and WorldCover inputs inside the submission ZIP, and the v0.25 scientific outputs from the archived scripts, then checks that the outputs shipped here are those regenerated ones. That is 16 rebuilt files and 19 byte comparisons, reported as `checks: 19`: each rebuilt file against its published or archived reference (16), plus three comparisons confirming that the v0.25 scientific files shipped here are the rebuilt ones. Fields that record the build time (`generated`, `generated_utc`) are set to the reference value before comparison and both values are reported; everything else must match byte for byte. The package is only read; add `--out=result.json` to save the full report.

What a pass means: the hash checks show that the files agree with `release-manifest.json`, and that manifest ships in the same package. They detect accidental change, incomplete downloads and line-ending conversion; they do not prove authenticity, because a copy in which both a file and its manifest entry were altered still passes. `--live` compares your copy with the public site, and `--regenerate` ties the 16 rebuilt files to the inputs and scripts in the package; neither authenticates those inputs themselves. For an independent anchor use the commit hash of the public Git repository.

Not covered here: routing of the 240 origin-destination pairs and the display routes, which need the private OSM inputs of the project, and re-downloading the raw sources. If you clone with Git on Windows, the included `.gitattributes` keeps line endings unchanged; for a clone made without it use `git clone -c core.autocrlf=false`.

The archived v0.29 scientific package and manuscript are immutable here. Website 0.30 changes layout and presents already-computed results; it does not change numerical models.

Sources, temporal/spatial support and licences: DATA-LICENSE.md, methodology dialog and final paper. This package does not contain a live monitoring service, validated walking navigation, restricted station transcriptions, correspondence or API credentials.
