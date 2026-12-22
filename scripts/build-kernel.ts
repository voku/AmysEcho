/** Compiles src/net/kernel.c to WebAssembly and writes it into src/net/kernel.ts. Needs clang with the wasm32 target; only for people who change the C file. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../src/net/kernel.c", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "kernel-"));
const out = join(folder, "kernel.wasm");
execFileSync("clang", ["--target=wasm32", "-O3", "-msimd128", "-ffast-math", "-nostdlib", "-fno-builtin", "-Wall", "-Werror", "-Wl,--no-entry", "-Wl,--strip-all", "-Wl,-z,stack-size=8192", "-Wl,--export=__heap_base", "-o", out, source], { stdio: "inherit" });
const bytes = readFileSync(out);
rmSync(folder, { recursive: true });
writeFileSync(new URL("../src/net/kernel.ts", import.meta.url), `/** Built from kernel.c by scripts/build-kernel.ts. Do not edit. */\nexport const KERNEL = "${bytes.toString("base64")}";\n/** SHA-256 of kernel.c, so that a test notices when one was changed without the other. */\nexport const SOURCE = "${createHash("sha256").update(readFileSync(source)).digest("hex")}";\n`);
console.log(`${bytes.length} bytes`);
