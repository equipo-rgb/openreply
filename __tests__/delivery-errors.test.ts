import { describe, expect, it } from "vitest";
import {
  classifySendError,
  isConfirmedSendRejection,
  isDeliveryUnconfirmed,
} from "@/lib/instagram/delivery-errors";

const cortado = (code: string) =>
  Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(code), { code }) });

describe("clasificación de fallos de envío", () => {
  it.each(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"])(
    "reintenta si nunca llegó a conectar (%s)",
    (code) => {
      const error = cortado(code);
      expect(isConfirmedSendRejection(error)).toBe(true);
      expect(classifySendError(error)).toBe(error);
    }
  );

  it.each(["ECONNRESET", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_SOCKET", "ETIMEDOUT"])(
    "no reintenta si pudo llegar a entregarse (%s)",
    (code) => {
      expect(isDeliveryUnconfirmed(classifySendError(cortado(code)))).toBe(true);
    }
  );

  it("no se fía de un error sin causa", () => {
    expect(isDeliveryUnconfirmed(classifySendError(new TypeError("fetch failed")))).toBe(true);
  });
});
