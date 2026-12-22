import { useEffect } from "preact/hooks";
import { FamilyScreen } from "./family.tsx";
import { Home } from "./home.tsx";
import { SettingsScreen } from "./settings.tsx";
import { Passport, Show } from "./show.tsx";
import { echo, family, notice, screen } from "./state.ts";
import { Teach } from "./teach.tsx";
import { Welcome } from "./welcome.tsx";
import { WordScreen } from "./word.tsx";

function Current() {
  const now = screen.value;
  if (now.at === "welcome" || family.child.value === null) return <Welcome />;
  switch (now.at) {
    case "show": return <Show />;
    case "passport": return <Passport />;
    case "family": return <FamilyScreen />;
    case "word": return <WordScreen key={now.wordId} wordId={now.wordId} />;
    case "teach": return <Teach key={now.wordId} wordId={now.wordId} />;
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
  // A new screen starts at its top.
  useEffect(() => { document.querySelector("main")?.scrollTo(0, 0); window.scrollTo(0, 0); }, [now]);
  return <><Current />{notice.value !== "" && <p class="notice" role="status">{notice.value}</p>}</>;
}
