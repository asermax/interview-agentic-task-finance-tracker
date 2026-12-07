import { z } from "zod";

export const DEFAULT_CURRENCY = "PLN";

export const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code (e.g. PLN, USD)");
