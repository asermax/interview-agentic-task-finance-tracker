import { formatCompactJson, formatDateTime, isIsoDate } from "../lib/format.ts";

interface Props {
  value: unknown;
}

export const JsonValue = ({ value }: Props) =>
  isIsoDate(value) ? (
    <span title={value}>{formatDateTime(value)}</span>
  ) : (
    <code className="json-inline">{formatCompactJson(value)}</code>
  );
