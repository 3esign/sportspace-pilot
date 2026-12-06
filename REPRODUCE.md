# SportSpace 0.30 reproducibility

Run `node tools/research-site-data-v030.cjs` in this folder to regenerate the displayed research dataset byte-for-byte from the three included v0.25 scientific outputs. Node standard library only; no network or new dependencies.

For independent reconstruction of the scientific calculations, extract `research/SportSpace_ICSIE_2026_submission.zip` into a separate directory and follow its REPRODUCIBILITY.md.

## Verify and regenerate this package yourself

Requires Node 18 or newer; no npm packages, no build step.

```
node tools/public-release-validate-v030.cjs                 # every file against release-manifest.json (SHA-256), then display fidelity
node tools/public-release-validate-v030.cjs --live          # the same hashes on https://3esign.github.io/sportspace-pilot/
node tools/public-release-validate-v030.cjs --regenerate    # rebuild research outputs in a temporary copy and compare bytes
node tools/display-fidelity-v030.cjs                        # display fidelity alone
```

## Display fidelity

Every validator run also checks that the map and the planning panel show the published routing result (`data/sportspace-data.js`, method_run_002, 240 origin-destination pairs). Each of the 228 routed pairs must have a drawn route and the 12 unrouted pairs none; the length of every drawn route (polyline plus the two snap segments, haversine) must be within 3 m of the stored `network_distance_m`, and the largest difference is reported (0.586 m for this release). The summaries the page derives from that matrix must equal it: the nearest destination of every origin by air and by network, which gives the headline finding that the nearest place changes for 5 of the 19 origins with a network result, the pair counts and the distance and time statistics. The planning code of the page, `planning.js`, is run for all four activity filters, six time thresholds (5-45 min) and every single-destination exclusion, 168 combinations, and its counts must equal an independent enumeration of the matrix; edge cases (inclusive threshold, unknown network distance kept distinct from zero, invalid threshold refused) are tested as well. The check also covers building heights, presence of every browser asset, licence files and the absence of private paths or personal OSM tags in the loaded assets. It reads only the package files and writes nothing. The base map (roads and other context surfaces) is not compared with anything. It does not show whether `network_distance_m` itself is right, and it does not render the page in a browser.

`--regenerate` uses only public inputs. It rebuilds the displayed research dataset from the three included v0.25 outputs, the environmental analysis from the raw CAMS and WorldCover inputs inside the submission ZIP, and the v0.25 scientific outputs from the archived scripts, then checks that the outputs shipped here are those regenerated ones. That is 16 rebuilt files and 19 byte comparisons, reported as `checks: 19`: each rebuilt file against its published or archived reference (16), plus three comparisons confirming that the v0.25 scientific files shipped here are the rebuilt ones. Fields that record the build time (`generated`, `generated_utc`) are set to the reference value before comparison and both values are reported; everything else must match byte for byte. The package is only read; add `--out=result.json` to save the full report.

What a pass means: the hash checks show that the files agree with `release-manifest.json`, and that manifest ships in the same package. They detect accidental change, incomplete downloads and line-ending conversion; they do not prove authenticity, because a copy in which both a file and its manifest entry were altered still passes. `--live` compares your copy with the public site, and `--regenerate` ties the 16 rebuilt files to the inputs and scripts in the package; neither authenticates those inputs themselves. For an independent anchor use the commit hash of the public Git repository.

Not covered here: routing of the 240 origin-destination pairs and building the display routes from OSM, which need the private OSM inputs of the project (the display fidelity check starts from their result), and re-downloading the raw sources. If you clone with Git on Windows, the included `.gitattributes` keeps line endings unchanged; for a clone made without it use `git clone -c core.autocrlf=false`.

The archived v0.29 scientific package and manuscript are immutable here. Website 0.30 changes layout and presents already-computed results; it does not change numerical models.

Sources, temporal/spatial support and licences: DATA-LICENSE.md, methodology dialog and final paper. This package does not contain a live monitoring service, validated walking navigation, restricted station transcriptions, correspondence or API credentials.
