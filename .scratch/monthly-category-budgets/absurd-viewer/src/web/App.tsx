import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import type { TaskFilter } from "../shared/api.ts";
import type { TaskState } from "../shared/task-states.ts";
import { Filters } from "./components/Filters.tsx";
import { IntervalControl } from "./components/IntervalControl.tsx";
import { RefreshControl } from "./components/RefreshControl.tsx";
import { TaskList } from "./components/TaskList.tsx";
import { TimeChart } from "./components/TimeChart.tsx";
import { useDebouncedValue } from "./hooks/useDebouncedValue.ts";
import { countByState } from "./lib/buckets.ts";
import { fetchHistogram, fetchQueues, fetchTasks } from "./lib/api.ts";
import { formatDateTime } from "./lib/format.ts";
import { QUERY_KEYS } from "./lib/query-keys.ts";
import { DEFAULT_REFRESH, REFRESH_OPTIONS, type RefreshKey } from "./lib/refresh-options.ts";
import { DEFAULT_RANGE, resolveRange, type PresetKey, type TimeRange } from "./lib/time-range.ts";
import { formatStep, pickBucketMs } from "./lib/time-scale.ts";

const PAGE_SIZE = 50;

export const App = () => {
  const queryClient = useQueryClient();

  const [range, setRange] = useState<TimeRange>(DEFAULT_RANGE);
  const [rangeHistory, setRangeHistory] = useState<TimeRange[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [refreshKey, setRefreshKey] = useState<RefreshKey>(DEFAULT_REFRESH);
  const [selectedQueues, setSelectedQueues] = useState<string[]>([]);
  const [selectedStates, setSelectedStates] = useState<TaskState[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);

  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const { from, to } = resolveRange(range, now);
  const bucketMs = pickBucketMs(to - from);
  const filter: TaskFilter = {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    queues: selectedQueues,
    states: selectedStates,
    q: debouncedSearch,
  };

  const queuesQuery = useQuery({ queryKey: QUERY_KEYS.queues, queryFn: fetchQueues });
  const histogramQuery = useQuery({
    queryKey: QUERY_KEYS.histogram(filter, bucketMs),
    queryFn: () => fetchHistogram(filter, bucketMs),
    placeholderData: keepPreviousData,
  });
  const tasksQuery = useQuery({
    queryKey: QUERY_KEYS.tasks(filter, page),
    queryFn: () => fetchTasks(filter, PAGE_SIZE, page * PAGE_SIZE),
    placeholderData: keepPreviousData,
  });

  // A relative range refetches by moving "now", which changes the query keys. An absolute range keeps its
  // keys, so its queries are invalidated instead. Expanded rows and the queue list refresh either way.
  const refresh = () => {
    setNow(Date.now());

    if (range.kind === "absolute") {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.all });
      return;
    }

    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.taskDetails });
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.queues });
  };

  // The timer reads the latest refresh through a ref so re-renders don't restart its countdown.
  const refreshRef = useRef(refresh);
  const refreshMs = REFRESH_OPTIONS[refreshKey].ms;

  useEffect(() => {
    refreshRef.current = refresh;
  });

  useEffect(() => {
    if (refreshMs == null) {
      return;
    }

    const timer = window.setInterval(() => refreshRef.current(), refreshMs);

    return () => window.clearInterval(timer);
  }, [refreshMs]);

  const changeRange = (next: TimeRange) => {
    setRangeHistory([...rangeHistory, range]);
    setRange(next);
    setNow(Date.now());
    setPage(0);
  };

  const handlePreset = (preset: PresetKey) => changeRange({ kind: "relative", preset });

  const handleAbsolute = (start: number, end: number) =>
    changeRange({ kind: "absolute", from: start, to: end });

  const handleBack = () => {
    const previous = rangeHistory.at(-1);

    if (previous == null) {
      return;
    }

    setRangeHistory(rangeHistory.slice(0, -1));
    setRange(previous);
    setNow(Date.now());
    setPage(0);
  };

  const handleReset = () => {
    setRangeHistory([]);
    setRange(DEFAULT_RANGE);
    setNow(Date.now());
    setPage(0);
  };

  const error = queuesQuery.error ?? histogramQuery.error ?? tasksQuery.error;
  const histogramRows = histogramQuery.data?.rows ?? [];
  const stateCounts = countByState(histogramRows);
  const totalInRange = Object.values(stateCounts).reduce((sum, count) => sum + count, 0);

  return (
    <div className="page">
      <header className="toolbar">
        <h1>Absurd tasks</h1>
        <IntervalControl
          range={range}
          from={from}
          to={to}
          canGoBack={rangeHistory.length > 0}
          onPreset={handlePreset}
          onCustom={handleAbsolute}
          onBack={handleBack}
          onReset={handleReset}
        />
        <RefreshControl
          refreshKey={refreshKey}
          lastUpdated={Math.max(histogramQuery.dataUpdatedAt, tasksQuery.dataUpdatedAt)}
          isFetching={histogramQuery.isFetching || tasksQuery.isFetching}
          onChange={setRefreshKey}
          onRefresh={refresh}
        />
      </header>

      {error == null ? null : <div className="banner">Could not load tasks: {error.message}</div>}

      <div className="range-summary muted">
        {formatDateTime(from)} → {formatDateTime(to)} · {formatStep(bucketMs)} buckets ·{" "}
        {totalInRange} tasks · drag across the chart to zoom
      </div>

      <TimeChart
        from={from}
        to={to}
        bucketMs={bucketMs}
        rows={histogramRows}
        onZoom={handleAbsolute}
      />

      <Filters
        queues={queuesQuery.data?.queues ?? []}
        selectedQueues={selectedQueues}
        selectedStates={selectedStates}
        stateCounts={stateCounts}
        search={search}
        onQueuesChange={(queues) => {
          setSelectedQueues(queues);
          setPage(0);
        }}
        onStatesChange={(states) => {
          setSelectedStates(states);
          setPage(0);
        }}
        onSearchChange={(value) => {
          setSearch(value);
          setPage(0);
        }}
      />

      <TaskList
        tasks={tasksQuery.data?.tasks ?? []}
        total={tasksQuery.data?.total ?? 0}
        page={page}
        pageSize={PAGE_SIZE}
        now={now}
        onPageChange={setPage}
      />
    </div>
  );
};
