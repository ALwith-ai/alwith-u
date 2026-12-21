import { expect, test } from "bun:test"

import { enterpriseFailure, parseEnterpriseError } from "../enterprise-failure"

test("each gateway code has one answer", () => {
  const answer = (code: string) => enterpriseFailure({ code, message: "" })
  expect(answer("cancelled")).toBeNull()
  expect(answer("unauthorized")).toBe("signIn")
  expect(answer("httpConnectionFailed")).toBe("network")
  expect(answer("rateLimitExceeded")).toBe("busy")
  expect(answer("serverOverloaded")).toBe("busy")
  expect(answer("storageUnavailable")).toBe("storage")
  expect(answer("internalServerError")).toBe("service")
  expect(enterpriseFailure(new Error("Invalid enterprise status"))).toBe("service")
})

test("the error field is a coded failure or null", () => {
  expect(parseEnterpriseError(null)).toBeNull()
  expect(
    parseEnterpriseError({ code: "unauthorized", message: "enterprise_login_required", httpStatusCode: 401 })
  ).toMatchObject({
    code: "unauthorized"
  })
  expect(() => parseEnterpriseError("enterprise_login_required")).toThrow()
})
