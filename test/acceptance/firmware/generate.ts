import path from "node:path";
import { generateFirmwareFixtures } from "../../support/generateFirmwareFixtures.ts";

const output = path.resolve("out/firmware");
const version = await generateFirmwareFixtures(output);

console.log(`Generated acceptance projects in ${output} using framework CLI ${version}.`);
