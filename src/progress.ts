import type { Progress } from "./media.ts";

export function progressText({ label, percent, speed, eta }: Progress) {
  const parts = [label];
  if (percent !== undefined) parts.push(`${percent}%`);
  if (speed)
    parts.push(
      speed >= 1048576
        ? `${(speed / 1048576).toFixed(1)} MiB/s`
        : `${Math.round(speed / 1024)} KiB/s`,
    );
  if (eta !== undefined)
    parts.push(`ETA ${Math.floor(eta / 60)}:${String(Math.floor(eta % 60)).padStart(2, "0")}`);
  return parts.join("  ");
}
