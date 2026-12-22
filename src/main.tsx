import { render } from "preact";
import { startVoices } from "./live/voice.ts";
import { App } from "./ui/app.tsx";
import { paintPeople } from "./ui/picture.tsx";
import { boot, family } from "./ui/state.ts";
import "./ui/style.css";

startVoices();
await boot();
const settings = family.child.value?.settings;
paintPeople(settings?.skin ?? 1, settings?.hair ?? 1);
render(<App />, document.getElementById("app")!);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("./sw.js")
    .then(() => navigator.serviceWorker.ready)
    // The hand tracker is large; it is stored once the board has long been usable.
    .then((registration) => setTimeout(() => registration.active?.postMessage("fill"), 8000))
    .catch((error: unknown) => console.warn("Offline copy not available:", error));
}
