import type { MockDefinition } from "@canvas/MockShape";
import { Browser } from "@canvas/kit/Browser";
import { HAND, INK, LINE, MUTED, sketchBorder } from "@canvas/kit/theme";

interface Props {
  description: string;
  amount: string;
  category: string;
  account: string;
}

const Field = ({ label, value }: { label: string; value: string }) => (
  <div style={{ margin: "6px 0" }}>
    <div style={{ fontSize: 13, color: MUTED }}>{label}</div>
    <div
      style={{
        border: `1.5px solid ${LINE}`,
        borderRadius: 6,
        padding: "3px 8px",
        fontSize: 16,
        background: "#fff",
      }}
    >
      {value}
    </div>
  </div>
);

export const mockup: MockDefinition<Props> = {
  width: 560,
  defaults: {
    description: "Fuel",
    amount: "-120.00",
    category: "Transport",
    account: "Main (PLN)",
  },
  render: ({ description, amount, category, account }) => (
    <div data-root style={{ fontFamily: HAND, color: INK }}>
      <Browser app="transactions">
        <div style={{ padding: 14, background: "#eef6f0" }}>
          <div style={{ fontSize: 20, marginBottom: 8 }}>Transactions</div>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              style={{
                height: 10,
                background: LINE,
                opacity: 0.5,
                borderRadius: 4,
                margin: "6px 0",
                width: `${90 - i * 12}%`,
              }}
            />
          ))}
          <div
            style={{
              margin: "12px auto 4px",
              width: "78%",
              background: "#fff",
              padding: 12,
              borderRadius: 10,
              ...sketchBorder(INK),
            }}
          >
            <div style={{ fontSize: 18, marginBottom: 4 }}>Add transaction</div>
            <Field label="Description" value={description} />
            <Field label="Amount" value={amount} />
            <Field label="Category" value={category} />
            <Field label="Account" value={account} />
            <div style={{ textAlign: "right", marginTop: 8 }}>
              <span
                style={{
                  display: "inline-block",
                  padding: "3px 14px",
                  borderRadius: 8,
                  background: INK,
                  color: "#fff",
                  fontSize: 15,
                }}
              >
                Save
              </span>
            </div>
          </div>
        </div>
      </Browser>
    </div>
  ),
};
