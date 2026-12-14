import { useGT } from "gt-react";
import { useState } from "react";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";

export function ForkContextMeter({ used, limit }: { used: number; limit: number }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [readings, setReadings] = useState([used]);
  if (readings.at(-1) !== used) setReadings([...readings.slice(-23), used]);
  const peak = Math.max(1, ...readings);
  const percent = Math.min(100, (100 * used) / limit);
  const tokens = formatContextWindowTokens(used, locale);
  const detail = gt`${{ used: used.toLocaleString(locale) }} of ${{ max: limit.toLocaleString(locale) }} tokens`;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={gt`Freehand context: ${{ detail }}`}
        render={
          <Button
            size="xs"
            variant="ghost-muted"
            className="shrink-0 [-webkit-app-region:no-drag]"
          />
        }
      >
        <svg
          aria-hidden
          className="size-3.5 -rotate-90"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
        >
          <circle cx="8" cy="8" r="6" opacity="0.22" />
          <circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray={`${percent} 100`} />
        </svg>
        <span dir="ltr" className="tabular-nums">
          {tokens}
        </span>
      </PopoverTrigger>
      <PopoverPopup align="end" width="md">
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <PopoverTitle>{gt`Context window`}</PopoverTitle>
            <span className="tabular-nums">{gt`${{ used: Math.round(percent) }}% used`}</span>
          </div>
          <div>
            <div
              className="mb-1.5 h-1.5 overflow-hidden rounded-full bg-muted-foreground/15"
              dir="ltr"
            >
              <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
            </div>
            <span className="tabular-nums">{detail}</span>
          </div>
          {readings.length > 1 ? (
            <div>
              <div className="mb-1 flex justify-between gap-2 text-muted-foreground">
                <span>{gt`Recent changes in this view`}</span>
                <span dir="ltr" className="tabular-nums">
                  {formatContextWindowTokens(readings[0]!, locale)} → {tokens}
                </span>
              </div>
              <svg aria-hidden viewBox="0 0 240 44" className="w-full text-primary">
                <polyline
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                  points={readings
                    .map(
                      (value, i) =>
                        `${2 + (236 * i) / (readings.length - 1)},${42 - (40 * value) / peak}`,
                    )
                    .join(" ")}
                />
                <circle cx="238" cy={42 - (40 * used) / peak} r="2" fill="currentColor" />
              </svg>
            </div>
          ) : null}
          <p className="leading-relaxed text-muted-foreground">{gt`This is the input to Freehand’s last model call, not the total for this chat. The count can drop when Freehand shortens tool results or summarizes older messages.`}</p>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
