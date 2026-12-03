import { z } from "zod";

const text = (max: number) => z.string().max(max);
const amount = z.number().min(0).max(1e10);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const block = z.object({ key: text(60), level: z.union([z.literal(1), z.literal(2)]), title: text(200), body: text(20000), optional: z.boolean(), on: z.boolean() });
const part = z.object({ amount, method: text(30), due: day.nullable(), note: text(200) });

export const templateSchema = z.object({ title: text(200), contractor: text(1000), signer: text(120), intro: text(4000), blocks: z.array(block).max(300) });

export const contractSchema = templateSchema.extend({
  number: text(40), date: day, city: text(80), term_days: z.number().int().min(0).max(3650),
  client: z.object({ name: text(200), doc: text(30), address: text(300), city: text(120), cep: text(20), phone: text(40), representative: text(200) }),
  work: z.object({ address: text(400), cno: text(60), registry: text(60), responsibles: text(300) }),
  items: z.array(z.object({ title: text(200), quantity: z.number().positive().max(100000), width: z.number().positive().max(1e6).nullable(), height: z.number().positive().max(1e6).nullable(), details: text(2000) })).max(300),
  quote_total: amount, discount: amount, total: amount,
  entry: z.array(part).max(20), balance: z.array(part).max(40),
  witnesses: z.boolean(),
});
