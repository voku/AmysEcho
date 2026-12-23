import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Word } from "../data/types.ts";
import { family } from "./state.ts";

/** The bundled pictures (Microsoft Fluent Emoji, MIT; see src/pictures/LICENSE.txt), inline so that skin and hair can match the child. */
const files = import.meta.glob<string>("../pictures/*.svg", { query: "?raw", import: "default", eager: true });
const library = new Map(Object.entries(files).map(([path, svg]) => [path.replace(/^.*\/(.+)\.svg$/, "$1"), svg]));
export const pictureNames: readonly string[] = [...library.keys()].sort();

export const SKINS: readonly (readonly [string, string, string, string])[] = [
  ["#ffc83d", "#fdbb11", "#ed9200", "#f59f00"],
  ["#ffd7c2", "#f4c6ad", "#e5af93", "#f1b99b"], ["#eebfaa", "#e4b29a", "#d19479", "#d6a089"],
  ["#c68d7b", "#bb806e", "#ab6a55", "#a9715f"], ["#966661", "#8b5c56", "#75443e", "#764c49"], ["#573739", "#4e3233", "#3d2123", "#341a1c"],
];
export const HAIRS: readonly (readonly [string, string])[] = [["#f1a11e", "#9c5410"], ["#8a4b2a", "#5e3018"], ["#e8b44c", "#a8752a"], ["#3b2a26", "#241815"], ["#c4532b", "#8c3517"]];

/** Colours of people and hands in the pictures, set once on the page. */
export function paintPeople(skin: number, hair: number): void {
  const [base, shade, line, fold] = SKINS[skin] ?? SKINS[0]!;
  const [locks, brow] = HAIRS[hair] ?? HAIRS[0]!;
  const style = document.documentElement.style;
  for (const [name, value] of Object.entries({ "--skin": base, "--skin-shade": shade, "--skin-line": line, "--skin-fold": fold, "--hair": locks, "--brow": brow })) style.setProperty(name, value);
}

export function LibraryPicture({ name }: { readonly name: string }) {
  const html = library.get(name);
  return html === undefined ? null : <span class="picture" aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** An address for a stored file, given back when it is no longer shown. */
export function useBlobUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (blob === undefined) { setUrl(undefined); return undefined; }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

export function WordPicture({ word }: { readonly word: Word }) {
  const own = word.picture === "own" ? family.media("picture", word.id)?.blob : undefined;
  const url = useBlobUrl(own);
  const initial = useMemo(() => [...word.label][0]?.toLocaleUpperCase("de") ?? "", [word.label]);
  if (url !== undefined) return <span class="picture photo"><img src={url} alt="" draggable={false} /></span>;
  if (word.picture.startsWith("lib:")) return <LibraryPicture name={word.picture.slice(4)} />;
  return <span class="picture letter" aria-hidden="true"><b>{initial}</b></span>;
}

/** Shows what the camera sees; mirrored for the front camera, as people know it from a mirror. */
export function Mirror({ stream, mirrored }: { readonly stream: MediaStream | null; readonly mirrored: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    if (element === null) return undefined;
    element.srcObject = stream;
    if (stream !== null) void element.play().catch(() => undefined);
    return () => { element.srcObject = null; };
  }, [stream]);
  return <video ref={video} class={mirrored ? "mirror flipped" : "mirror"} muted playsInline aria-hidden="true" />;
}
