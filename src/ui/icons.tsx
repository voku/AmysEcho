/** Small line icons, drawn for this app (MIT). Decoration only: the control around them carries the name. */
import type { ComponentChildren } from "preact";

const line = (children: ComponentChildren) => () => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">{children}</svg>
);

export const Speaker = line(<><path d="M4 9.5v5h3.5L12 18.5v-13L7.500 9.5z" fill="currentColor" /><path d="M15.500 9a4.200 4.200 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11" /></>);
export const Expand = line(<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />);
export const Cross = line(<path d="M6 6l12 12M18 6L6 18" />);
export const Check = line(<path d="M4.500 12.500l5 5 10-11" />);
export const Back = line(<path d="M14.500 5l-7 7 7 7" />);
export const Family = line(<><circle cx="8" cy="8" r="3" /><circle cx="17" cy="10" r="2.200" /><path d="M2.500 19.500c.3-3.800 2.600-6 5.500-6s5.200 2.200 5.500 6M15 14.600c.6-.3 1.300-.5 2-.5 2.300 0 4 1.700 4.300 4.900" /></>);
export const Ear = line(<><path d="M7 9.500a5.500 5.500 0 1 1 11 0c0 3.500-3 4.200-3.700 7-.5 2-1.600 3.500-3.500 3.500A3.300 3.300 0 0 1 7.500 17" /><path d="M10 9.700a2.500 2.500 0 0 1 5 0c0 1.500-1.600 1.800-1.900 3.300" /></>);
export const Hand = line(<path d="M8 12V5.500a1.500 1.500 0 0 1 3 0V11m0-1V4a1.500 1.500 0 0 1 3 0v7m0-5a1.500 1.500 0 0 1 3 0v7m0-3a1.500 1.500 0 0 1 3 0c0 6-1.500 11-7.500 11-3.500 0-5-2-6.700-5l-2-3.500A1.500 1.500 0 0 1 6.300 12L8 14.500" transform="translate(-.8 -.2)" />);
export const Plus = line(<path d="M12 5v14M5 12h14" />);
export const Bin = line(<path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10.500 11v5.500M13.500 11v5.500" />);
export const Turn = line(<path d="M5 9a7.500 7.500 0 0 1 13.500-1.500L20 9.500M20 4.500v5h-5M19 15a7.500 7.500 0 0 1-13.500 1.500L4 14.500M4 19.500v-5h5" />);
export const Printer = line(<path d="M7 9V3.500h10V9M7 17H4v-8h16v8h-3M7 14h10v6.500H7z" />);
export const Play = line(<path d="M7 4.500l12 7.500-12 7.500z" fill="currentColor" />);
export const Camera = line(<><path d="M4 8h3.500L9 5.500h6L16.500 8H20v11H4z" /><circle cx="12" cy="13" r="3.500" /></>);
export const Gear = line(<><circle cx="12" cy="12" r="3.200" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M5.600 18.400l2.100-2.100M16.300 7.700l2.100-2.100" /></>);
export const Talk = line(<path d="M4 5h16v11h-8.500L7 20v-4H4z" />);
export const Next = line(<path d="M9.500 5l7 7-7 7" />);

/** The sign of Echo: a point with waves to both sides. */
export function EchoSign() {
  return (
    <svg class="echo-sign" viewBox="0 0 64 64" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round">
      <circle cx="32" cy="32" r="7" fill="currentColor" stroke="none" />
      <path class="wave near" stroke-width="4.500" d="M21 22a14 14 0 0 0 0 20M43 22a14 14 0 0 1 0 20" />
      <path class="wave far" stroke-width="4" d="M13.500 14.500a24.700 24.700 0 0 0 0 35M50.500 14.500a24.700 24.700 0 0 1 0 35" />
    </svg>
  );
}
