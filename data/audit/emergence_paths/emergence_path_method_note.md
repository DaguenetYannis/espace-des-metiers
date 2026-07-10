# Emergence path prototype

This prototype builds an analytical path record for every department-year and PCS target.

## Inputs

- PCS labels and communities: `public/data/occupation-space/nodes.json`
- PCS relatedness: `public/data/occupation-space/edges.json`
- Department-year presence: `public/data/occupation-space/presence_by_department_year.json`
- Department-year density top-k: `public/data/occupation-space/density_by_department_year.json`
- Predictions and gateway flags, when available: `public/data/occupation-space/predictions_by_department_year.json`

## Record fields

- `present`: whether the target PCS is present in the department-year.
- `target_pcs`: PCS code. Use `nodes.json` to recover labels in compact partition files.
- `current_density`: Hidalgo density for the target when exported in the density top-k; omitted otherwise.
- `opportunity_rank`: rank among exported absent opportunities when the target is absent and in the density top-k.
- `present_contributors`: present PCS linked to the target by Hidalgo relatedness >= 0.7, sorted by relatedness.
- `missing_bridges`: absent related PCS with exported local density, sorted by `relatedness * local_density`.

## Bridge rule

A missing bridge must be absent locally, related to the target, available in the exported density top-k, and not flagged as `broad` or `institutional` when gateway flags are available. Its score is:

```
bridge_score = relatedness(bridge, target) * local_density(bridge)
```

Because the density export is already a top-k opportunity table, bridge candidates are restricted to locally accessible occupations. This keeps the prototype small and interpretable, but it means bridges outside the exported top-k cannot be discovered yet.

## Current limitation

The current public density file contains 25 opportunities per department-year, not a full department-year by PCS density matrix. Therefore `current_density` is unavailable for present PCS and for absent PCS outside that exported top-k. For full target coverage, the next data build should export a compact full density matrix or a wider candidate set.
