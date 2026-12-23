import { useEffect, useRef } from "preact/hooks";
import { FamilyScreen } from "./family.tsx";
import { Home } from "./home.tsx";
import { SettingsScreen } from "./settings.tsx";
import { Passport, Show } from "./show.tsx";
import { dropOldNotice, dropPuzzle, echo, family, notice, screen } from "./state.ts";
import { Teach } from "./teach.tsx";
import { Welcome } from "./welcome.tsx";
import { WordScreen } from "./word.tsx";

function Current() {
  const now = screen.value;
  if (now.at === "welcome" || family.child.value === null) return <Welcome />;
  const child = family.child.value.id;
  // Another window may have deleted the word that is open here.
  if ((now.at === "word" || now.at === "teach") && family.word(now.wordId) === undefined) return <FamilyScreen />;
  switch (now.at) {
    case "show": return <Show text={now.text} back={now.back} />;
    case "passport": return <Passport />;
    case "family": return <FamilyScreen />;
    case "word": return <WordScreen key={`${child}/${now.wordId}`} wordId={now.wordId} />;
    case "teach": return <Teach key={`${child}/${now.wordId}`} wordId={now.wordId} />;
    case "settings": return <SettingsScreen />;
    default: return <Home />;
  }
}

export function App() {
  const now = screen.value;
  const child = family.child.value?.id;
  // The board comes first; then, unseen, what listening will need.
  useEffect(() => {
    if (child === undefined) return undefined;
    const timer = setTimeout(() => echo.warmUp(), 1500);
    return () => clearTimeout(timer);
  }, [child]);
  // A new screen starts at its top, and a screen reader starts at its title.
  const first = useRef(true);
  useEffect(() => {
    window.scrollTo(0, 0);
    dropOldNotice();
    if (first.current) { first.current = false; return; }
    // Echo does not listen on behind another screen, to people who only read there.
    if (now.at === "show" || now.at === "passport") echo.dismiss();
    if (now.at !== "home") dropPuzzle();
    const title = document.querySelector<HTMLElement>("main h1");
    title?.setAttribute("tabindex", "-1");
    title?.focus({ preventScroll: true });
  }, [now]);
  const said = notice.value;
  return <><Current />{said !== null && <p class="notice" role="status">{said.text}{said.undo !== undefined && <button type="button" onClick={() => { said.undo!(); notice.value = null; }}>Rückgängig</button>}</p>}</>;
}
