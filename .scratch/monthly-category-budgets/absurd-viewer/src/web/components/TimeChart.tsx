import { useMemo, useRef, useState, type PointerEvent } from "react";

import type { HistogramRow } from "../../shared/api.ts";
import { TASK_STATE_NAMES, TASK_STATES } from "../../shared/task-states.ts";
import { useElementWidth } from "../hooks/useElementWidth.ts";
import { buildBuckets } from "../lib/buckets.ts";
import { formatDateTime } from "../lib/format.ts";
import { formatTick, pickTicks } from "../lib/time-scale.ts";

interface Props {
  from: number;
  to: number;
  bucketMs: number;
  rows: HistogramRow[];
  onZoom: (from: number, to: number) => void;
}

const HEIGHT = 150;
const PAD_LEFT = 36;
const PAD_RIGHT = 8;
const PAD_TOP = 8;
const PAD_BOTTOM = 20;
const MIN_DRAG_PX = 4;

const TICK_EDGE_PX = 16;

const niceCeil = (value: number) => {
  const magnitude = 10 ** Math.floor(Math.log10(value));

  return (
    [1, 2, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= value) ??
    value
  );
};

export const TimeChart = ({ from, to, bucketMs, rows, onZoom }: Props) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(containerRef);
  const [drag, setDrag] = useState<{ startX: number; currentX: number } | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const buckets = useMemo(() => buildBuckets(from, to, bucketMs, rows), [from, to, bucketMs, rows]);
  const { step, ticks } = useMemo(() => pickTicks(from, to), [from, to]);
  const yMax = niceCeil(Math.max(1, ...buckets.map((bucket) => bucket.total)));

  const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT);
  const plotHeight = HEIGHT - PAD_TOP - PAD_BOTTOM;
  const xOf = (at: number) => PAD_LEFT + ((at - from) / (to - from)) * plotWidth;
  const timeOf = (x: number) =>
    from + Math.min(1, Math.max(0, (x - PAD_LEFT) / plotWidth)) * (to - from);
  const yOf = (count: number) => PAD_TOP + plotHeight - (count / yMax) * plotHeight;

  // Labels at the plot's edges grow inward so they aren't clipped by the SVG.
  const tickAnchor = (x: number) => {
    if (x < PAD_LEFT + TICK_EDGE_PX) {
      return "start";
    }

    return x > PAD_LEFT + plotWidth - TICK_EDGE_PX ? "end" : "middle";
  };

  const localX = (event: PointerEvent<SVGRectElement>) =>
    event.clientX - event.currentTarget.ownerSVGElement!.getBoundingClientRect().left;

  const handlePointerDown = (event: PointerEvent<SVGRectElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ startX: localX(event), currentX: localX(event) });
  };

  const handlePointerMove = (event: PointerEvent<SVGRectElement>) => {
    const x = localX(event);

    if (drag != null) {
      setDrag({ ...drag, currentX: x });
      return;
    }

    const index = buckets.findIndex(
      (bucket) => timeOf(x) >= bucket.start && timeOf(x) < bucket.start + bucketMs,
    );
    setHoverIndex(index === -1 ? null : index);
  };

  const handlePointerUp = () => {
    if (drag != null && Math.abs(drag.currentX - drag.startX) >= MIN_DRAG_PX) {
      onZoom(
        Math.round(timeOf(Math.min(drag.startX, drag.currentX))),
        Math.round(timeOf(Math.max(drag.startX, drag.currentX))),
      );
    }

    setDrag(null);
    setHoverIndex(null);
  };

  const hovered = hoverIndex == null ? null : buckets[hoverIndex];

  return (
    <div className="chart" ref={containerRef}>
      {width > 0 ? (
        <svg width={width} height={HEIGHT} role="img" aria-label="Tasks per time bucket">
          {[yMax / 2, yMax].map((value) => (
            <g key={value}>
              <line
                className="grid"
                x1={PAD_LEFT}
                x2={PAD_LEFT + plotWidth}
                y1={yOf(value)}
                y2={yOf(value)}
              />
              <text className="axis-label" x={PAD_LEFT - 4} y={yOf(value) + 3} textAnchor="end">
                {value}
              </text>
            </g>
          ))}

          {buckets.map((bucket, index) => {
            const left = Math.max(PAD_LEFT, xOf(bucket.start));
            const right = Math.min(PAD_LEFT + plotWidth, xOf(bucket.start + bucketMs));
            const barWidth = Math.max(1, right - left - 1);
            let stacked = 0;

            return (
              <g key={bucket.start} opacity={hoverIndex == null || hoverIndex === index ? 1 : 0.6}>
                {TASK_STATE_NAMES.map((state) => {
                  const count = bucket.counts[state];

                  if (count === 0) {
                    return null;
                  }

                  const top = yOf(stacked + count);
                  const bottom = yOf(stacked);
                  stacked += count;

                  return (
                    <rect
                      key={state}
                      x={left}
                      y={top}
                      width={barWidth}
                      height={Math.max(1, bottom - top)}
                      fill={TASK_STATES[state].color}
                    />
                  );
                })}
              </g>
            );
          })}

          <line className="axis" x1={PAD_LEFT} x2={PAD_LEFT + plotWidth} y1={yOf(0)} y2={yOf(0)} />
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="axis" x1={xOf(tick)} x2={xOf(tick)} y1={yOf(0)} y2={yOf(0) + 4} />
              <text
                className="axis-label"
                x={xOf(tick)}
                y={HEIGHT - 4}
                textAnchor={tickAnchor(xOf(tick))}
              >
                {formatTick(tick, step)}
              </text>
            </g>
          ))}

          {drag != null ? (
            <rect
              className="selection"
              x={Math.min(drag.startX, drag.currentX)}
              y={PAD_TOP}
              width={Math.abs(drag.currentX - drag.startX)}
              height={plotHeight}
            />
          ) : null}

          <rect
            className="overlay"
            x={PAD_LEFT}
            y={PAD_TOP}
            width={plotWidth}
            height={plotHeight}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => setHoverIndex(null)}
          />
        </svg>
      ) : null}

      {hovered != null && drag == null ? (
        <div
          className="tooltip"
          style={{ left: Math.min(xOf(hovered.start + bucketMs) + 8, width - 210), top: PAD_TOP }}
          role="tooltip"
        >
          <div className="tooltip-title">
            {formatDateTime(hovered.start)} → {formatDateTime(hovered.start + bucketMs)}
          </div>
          {TASK_STATE_NAMES.filter((state) => hovered.counts[state] > 0).map((state) => (
            <div key={state} className="tooltip-row">
              <span className="dot" style={{ background: TASK_STATES[state].color }} />
              {state}
              <span className="tooltip-count">{hovered.counts[state]}</span>
            </div>
          ))}
          {hovered.total === 0 ? <div className="muted">no tasks</div> : null}
        </div>
      ) : null}
    </div>
  );
};
