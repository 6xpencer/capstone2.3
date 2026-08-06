# System Fixes Implementation

## Scope

- Contract Management email delivery must actually send the client invitation before the contract is saved as successful.
- Contract Management buttons and action rows must wrap cleanly without overlapping cards or labels.
- Approval timing labels must be removed from the active system UI and notification/report surfaces.
- Global buttons must be more resilient so labels stay inside their button/card containers.
- Notifications must use the same soft coral card treatment across user types.
- Client creation controls must avoid the strong blue active/focus highlight.

## Completed Changes

- Contract email creation now fails with an error if PHPMailer cannot deliver the client invitation, and the pending contract record is cleaned up.
- Contract Management header, filters, Send Contract button, and modal action buttons now wrap responsively.
- Contract Management primary actions were reduced to compact normal button sizing and moved into right-aligned action rows.
- Approval timing labels, filters, dashboard cards, table columns, detail fields, notification reminders, and report catalog access were removed from active workflows.
- Global button CSS now prevents full-width/flex-stretched buttons, caps long action labels, and lets button rows wrap inside cards.
- Notification dropdowns, notification center, and the full notifications page now share the same coral unread state, neutral read cards, and softened focus styling.
- Client creation service/checklist selection and submit focus states now use softer neutral/coral highlights instead of strong blue.

## Verification

- `npx tsc --noEmit --pretty false` passed.
- Run `npm run lint` or `npm run build` for broader frontend checks.
- Test Contract Management by sending a contract to a client with a valid email and confirming the API only returns success when the email sends.
