import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve('public/data/occupation-space');
const outputRoot = path.join(root, 'by-department-year');

async function readJson(fileName) {
  return JSON.parse(await readFile(path.join(root, fileName), 'utf8'));
}

function rowsFor(source, department, year) {
  return source?.[department]?.[String(year)] ?? [];
}

async function main() {
  const [departments, years, presence, density, predictions] = await Promise.all([
    readJson('departments.json'),
    readJson('years.json'),
    readJson('presence_by_department_year.json'),
    readJson('density_by_department_year.json'),
    readJson('predictions_by_department_year.json')
  ]);

  await mkdir(outputRoot, { recursive: true });

  let written = 0;
  let bytes = 0;

  for (const department of departments) {
    const departmentCode = String(department.code);
    const departmentDir = path.join(outputRoot, departmentCode);
    await mkdir(departmentDir, { recursive: true });

    for (const year of years) {
      const payload = {
        department: departmentCode,
        year: Number(year),
        presence: rowsFor(presence, departmentCode, year),
        density: rowsFor(density, departmentCode, year),
        predictions: rowsFor(predictions, departmentCode, year)
      };
      const json = JSON.stringify(payload);
      await writeFile(path.join(departmentDir, `${year}.json`), json);
      written += 1;
      bytes += Buffer.byteLength(json);
    }
  }

  const manifest = {
    created_by: 'scripts/splitOccupationTerritorialData.mjs',
    files: written,
    bytes
  };

  await writeFile(path.join(outputRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Wrote ${written} department-year files (${bytes} bytes total).`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

