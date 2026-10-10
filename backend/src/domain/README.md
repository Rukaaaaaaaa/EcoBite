# domain

Pure business rules, no NestJS / Mongoose imports. Most files are copied from
the app so the server enforces exactly what the UI shows:

| backend                        | app                                         |
| ------------------------------ | ------------------------------------------- |
| `types/*`                      | `src/types/*`                               |
| `order-lifecycle.ts`           | `src/utils/order-lifecycle.ts`              |
| `order-pricing.ts`             | `src/utils/order-pricing.ts`                |
| `order-code.ts`                | `src/utils/order-code.ts`                   |
| `pickup-window.ts`             | `src/features/checkout/checkout-logic.ts`   |
| `phone.ts`                     | `src/utils/auth-validation.ts`              |
| `policy.ts`                    | `src/constants/policy.ts`, `order-status.ts`|

Deliberate differences: `order-lifecycle.ts` stamps `statusHistory` /
`cancelledAt` in Vietnam time (`toBusinessIso`, `…+07:00`) instead of UTC, and
`order-code.ts` takes the month in Vietnam time. Both parse the same in the app.

Changing a rule means changing both copies (a shared package is the
long-term fix). Errors are `DomainError` with a stable `code`.
