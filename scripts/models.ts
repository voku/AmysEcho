/**
 * Puts the hand tracker's files where the app finds them: public/eye-<digest>/.
 *
 * Nothing of it is committed. The runtime comes from the pinned package
 * @mediapipe/tasks-vision, the two models from Google's model storage. Every
 * file is checked against the sums below; a mismatch stops the build. The
 * folder is named after its contents, so a cached copy can never be mixed
 * with a newer one. The browser gets everything from the app's own address.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const store = "https://storage.googleapis.com/mediapipe-models/";
interface File { readonly path: string; readonly from: string; readonly sum: string }
const FILES: readonly File[] = [
  { path: "wasm/vision_wasm_module_internal.js", from: "node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.js", sum: "1f1d6215324a1fe62f6742d49a3db911170987ca18ad8c1b75f1a1c82acf2b44" },
  { path: "wasm/vision_wasm_module_internal.wasm", from: "node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.wasm", sum: "617b8e0248dbd27e9d7ece4218004eae4cefb499196d1bb4fa0e3fef21708756" },
  { path: "hand_landmarker.task", from: `${store}hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`, sum: "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1" },
  { path: "pose_landmarker_lite.task", from: `${store}pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`, sum: "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a" },
];
export const EYE_FOLDER = `eye-${createHash("sha256").update(FILES.map((file) => `${file.path} ${file.sum}`).join("\n")).digest("hex").slice(0, 12)}`;

const target = new URL(`public/${EYE_FOLDER}/`, root);

function checked(bytes: Buffer, file: File): Buffer {
  const sum = createHash("sha256").update(bytes).digest("hex");
  if (sum !== file.sum) throw new Error(`${file.path} has sha256 ${sum}, expected ${file.sum}`);
  return bytes;
}

async function fetched(address: string): Promise<Buffer> {
  const response = await fetch(address);
  if (!response.ok) throw new Error(`${address} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

export async function placeModels(): Promise<void> {
  for (const file of FILES) {
    const place = new URL(file.path, target);
    const there = await readFile(place).then((bytes) => checked(bytes, file)).catch(() => null);
    if (there !== null) continue;
    const bytes = checked(file.from.startsWith("https:") ? await fetched(file.from) : await readFile(new URL(file.from, root)), file);
    await mkdir(new URL("./", place), { recursive: true });
    const partial = new URL(`${place.href}.partial`);
    await writeFile(partial, bytes);
    await rename(partial, place);
    console.log(`placed ${EYE_FOLDER}/${file.path}`);
  }
  // Folders of earlier versions would only make the app larger.
  for (const name of await readdir(new URL("public/", root))) {
    if (/^eye-[0-9a-f]{12}$/.test(name) && name !== EYE_FOLDER) await rm(new URL(`public/${name}`, root), { recursive: true });
  }
}

if (process.argv[1] !== undefined && import.meta.url === new URL(`file://${process.argv[1]}`).href) await placeModels();
