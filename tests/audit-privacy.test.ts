import { expect, test } from "vitest";
import { protectedValue } from "@/lib/audit-privacy";
import { changedFields } from "@/components/audit-log-page";

test("telefone, documento e e-mail aparecem mascarados", () => {
  expect(protectedValue("phone", "(47) 99699-0082")).toBe("(••) •••••-0082");
  expect(protectedValue("tax_id", "529.982.247-25")).toBe("•••.•••.247-25");
  expect(protectedValue("tax_id", "11.222.333/0001-81")).toBe("••.•••.•••/0001-81");
  expect(protectedValue("email", "maria@exemplo.com")).toBe("m•••@exemplo.com");
});
test("caminho de arquivo, snapshot e JSON bruto não aparecem", () => {
  for (const key of ["pdf_path", "pdf_url", "storage_path", "snapshot", "metadata"]) expect(protectedValue(key, "x/y.pdf")).toBe("(dado técnico oculto)");
  expect(protectedValue("items", { a: 1 })).toBe("(dado técnico oculto)");
});
test("campo comum e valor vazio passam", () => {
  expect(protectedValue("name", "Maria")).toBeUndefined();
  expect(protectedValue("phone", "")).toBeUndefined();
});
test("a lista de alterações usa os valores protegidos", () => {
  const [change] = changedFields({ action: "UPDATE", old_data: { phone: "(47) 99699-0082" }, new_data: { phone: "(47) 98888-7777" } });
  expect(change).toEqual({ field: "Telefone", before: "(••) •••••-0082", after: "(••) •••••-7777" });
});
