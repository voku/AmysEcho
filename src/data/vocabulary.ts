import type { Word } from "./types.ts";

export interface Page { readonly id: string; readonly label: string; readonly picture: string; readonly colour: string }

/** Tiles per page that are always in view; own words come after them. */
export const PAGE_SLOTS = 12;

/** Where the family's own words go unless they choose another page. */
export const OWN_PAGE = "eigene";

export const PAGES: readonly Page[] = [
  { id: "wichtig", label: "Wichtig", picture: "ja", colour: "sun" },
  { id: "essen", label: "Essen", picture: "apfel", colour: "leaf" },
  { id: "spielen", label: "Spielen", picture: "ball", colour: "sky" },
  { id: "menschen", label: "Menschen", picture: "mama", colour: "coral" },
  { id: "gefuehle", label: "Gefühle", picture: "froh", colour: "plum" },
  { id: "koerper", label: "Körper", picture: "bauch", colour: "rose" },
  { id: "unterwegs", label: "Unterwegs", picture: "zuhause", colour: "sea" },
  { id: "alltag", label: "Alltag", picture: "hallo", colour: "sand" },
  // Only there once the family has added a word to it.
  { id: OWN_PAGE, label: "Eigene", picture: "eigene", colour: "grape" },
];

/**
 * A first vocabulary: small words for every situation first, then things,
 * people and feelings. [id, label, what is said]. Things, people and parts of
 * the body are said as a single word, because only she knows what she means by
 * them ("Aua" and then "Bauch" says where); needs and feelings are said as a
 * sentence. The family can change every one of them.
 */
const WORDS: Record<string, readonly (readonly [string, string, string])[]> = {
  wichtig: [
    ["ja", "Ja", "Ja."], ["nein", "Nein", "Nein."], ["hilfe", "Hilfe", "Kannst du mir bitte helfen?"],
    ["mehr", "Mehr", "Ich möchte noch mehr."], ["fertig", "Fertig", "Ich bin fertig."], ["nochmal", "Noch mal", "Noch mal, bitte!"],
    ["trinken", "Trinken", "Ich möchte etwas trinken."], ["essen", "Essen", "Ich möchte etwas essen."], ["toilette", "Toilette", "Ich muss auf die Toilette."],
    ["aua", "Aua", "Aua, mir tut etwas weh."], ["stopp", "Stopp", "Stopp! Hör bitte auf."], ["pause", "Pause", "Ich brauche eine Pause."],
  ],
  essen: [
    ["wasser", "Wasser", "Wasser"], ["saft", "Saft", "Saft"], ["milch", "Milch", "Milch"],
    ["brot", "Brot", "Brot"], ["apfel", "Apfel", "Apfel"], ["banane", "Banane", "Banane"],
    ["keks", "Keks", "Keks"], ["eis", "Eis", "Eis"], ["nudeln", "Nudeln", "Nudeln"],
    ["kaese", "Käse", "Käse"], ["hunger", "Hunger", "Ich habe Hunger."], ["durst", "Durst", "Ich habe Durst."],
  ],
  spielen: [
    ["spielen", "Spielen", "Spielst du mit mir?"], ["ball", "Ball", "Ball"], ["buch", "Buch", "Buch"],
    ["puppe", "Puppe", "Puppe"], ["malen", "Malen", "Ich möchte malen."], ["musik", "Musik", "Ich möchte Musik hören."],
    ["tanzen", "Tanzen", "Ich möchte tanzen."], ["schaukel", "Schaukeln", "Ich möchte schaukeln."], ["fahrrad", "Fahrrad", "Fahrrad"],
    ["tablet", "Tablet", "Tablet"], ["fernsehen", "Fernsehen", "Ich möchte etwas anschauen."], ["spielplatz", "Spielplatz", "Ich möchte auf den Spielplatz."],
  ],
  menschen: [
    ["mama", "Mama", "Mama"], ["papa", "Papa", "Papa"], ["ich", "Ich", "Ich"],
    ["oma", "Oma", "Oma"], ["opa", "Opa", "Opa"], ["du", "Du", "Du"],
    ["bruder", "Bruder", "Mein Bruder"], ["schwester", "Schwester", "Meine Schwester"], ["freund", "Freunde", "Meine Freunde"],
    ["baby", "Baby", "Baby"], ["hund", "Hund", "Hund"], ["katze", "Katze", "Katze"],
  ],
  gefuehle: [
    ["froh", "Froh", "Ich freue mich!"], ["traurig", "Traurig", "Ich bin traurig."], ["wuetend", "Wütend", "Ich bin wütend."],
    ["angst", "Angst", "Ich habe Angst."], ["muede", "Müde", "Ich bin müde."], ["krank", "Krank", "Ich fühle mich krank."],
    ["kalt", "Kalt", "Mir ist kalt."], ["heiss", "Heiß", "Mir ist zu warm."], ["laut", "Zu laut", "Das ist mir zu laut."],
    ["lieb-haben", "Lieb haben", "Ich hab dich lieb."], ["leise", "Leise", "Bitte leise sein."], ["arzt", "Arzt", "Arzt"],
  ],
  koerper: [
    ["kopf", "Kopf", "Kopf"], ["ohr", "Ohr", "Ohr"], ["auge", "Auge", "Auge"],
    ["zahn", "Zahn", "Zahn"], ["hals", "Hals", "Hals"], ["bauch", "Bauch", "Bauch"],
    ["arm", "Arm", "Arm"], ["hand", "Hand", "Hand"], ["bein", "Bein", "Bein"],
    ["fuss", "Fuß", "Fuß"], ["po", "Po", "Po"], ["pflaster", "Pflaster", "Ich brauche ein Pflaster."],
  ],
  unterwegs: [
    ["zuhause", "Nach Hause", "Ich möchte nach Hause."], ["draussen", "Raus", "Ich möchte nach draußen."], ["kindergarten", "Kindergarten", "Kindergarten"],
    ["gehen", "Gehen", "Ich möchte jetzt gehen."], ["kommen", "Komm", "Komm bitte her!"], ["warten", "Warten", "Warte bitte!"],
    ["auto", "Auto", "Auto"], ["schuhe", "Schuhe", "Schuhe"], ["jacke", "Jacke", "Jacke"],
    ["schule", "Schule", "Schule"], ["pferd", "Pferd", "Pferd"], ["kaputt", "Kaputt", "Das ist kaputt."],
  ],
  alltag: [
    ["hallo", "Hallo", "Hallo!"], ["tschuess", "Tschüss", "Tschüss!"], ["danke", "Danke", "Danke!"],
    ["bitte", "Bitte", "Bitte!"], ["haben", "Haben", "Ich möchte das haben."], ["was", "Was?", "Was ist das?"],
    ["wo", "Wo?", "Wo ist das?"], ["schlafen", "Schlafen", "Ich möchte schlafen."], ["anziehen", "Anziehen", "Ich möchte mich anziehen."],
    ["baden", "Baden", "Ich möchte baden."], ["haende-waschen", "Hände waschen", "Ich möchte meine Hände waschen."], ["gross", "Groß", "Groß"],
  ],
};

export function firstWords(): Word[] {
  return Object.entries(WORDS).flatMap(([page, words]) => words.map(([id, label, say], slot) => ({
    id, label, say, picture: `lib:${id}`, page, slot, hidden: false, soundsLike: "", signNote: "",
  })));
}
