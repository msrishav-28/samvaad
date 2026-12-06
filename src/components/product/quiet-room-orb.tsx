"use client";
import { BaseThinkingOrb } from "@/components/ui/thinking-orb";

export function QuietRoomOrb({
  active,
  volume,
  connecting = false,
}: {
  active: boolean;
  volume: number;
  connecting?: boolean;
}) {
  const speaking = active && volume > 0.04;
  const speed = speaking ? 1.0 : connecting ? 0.8 : active ? 0.45 : 0.3;
  const scale = speaking
    ? 0.72 + Math.min(0.08, volume * 0.12)
    : connecting
      ? 0.73
      : active
        ? 0.74
        : 0.71;
  const pulse = speaking
    ? undefined
    : connecting
      ? { amplitude: 0.03, periodSeconds: 2.4 }
      : active
        ? { amplitude: 0.012, periodSeconds: 4.0 }
        : { amplitude: 0.01, periodSeconds: 7.0 };

  return (
    <div
      className="rounded-3xl bg-manilla/60 border border-stone p-4"
      aria-hidden="true"
    >
      <BaseThinkingOrb
        mode="globe"
        surface="light"
        size={220}
        speed={speed}
        scale={scale}
        pulse={pulse}
        playback="play"
        showCaption={false}
      />
    </div>
  );
}
