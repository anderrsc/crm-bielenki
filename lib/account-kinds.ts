// Tipos de conta financeira (QA-014). Fica fora do arquivo "use server", que só pode exportar funções assíncronas.
export const ACCOUNT_KINDS = { banco: "Banco", pix: "Pix", caixa: "Caixa", pessoa: "Pessoa", fornecedor: "Fornecedor", a_classificar: "A classificar" } as const;
export type ReceivingAccountKind = keyof typeof ACCOUNT_KINDS;
