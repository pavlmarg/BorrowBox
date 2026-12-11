# ADR-0030: Reviews and trust signals

**Status:** Accepted. Phase 6. Reviews start as a module inside Bookings (like Messaging, ADR-0017) until their contracts settle; ARCHITECTURE lists a Reviews service for later. Reporting reviews and the admin's part are [ADR-0031](0031-admin-area.md); the ID badge is [ADR-0032](0032-id-verification.md).

## Context
Neighbours lend things to strangers. Before saying yes, a lender wants to know whether the renter returns things, and a renter whether the lender is fair. Reviews are the usual answer, but they come with known problems: people review in retaliation, give everyone five stars, or put phone numbers in the text. A single "trust score" hides what it's made of and invites gaming. Bookings already knows who did what (it holds the bookings, handoffs and claims), so it is the natural home for reviews, as it was for chat.

## Decision
- **Who reviews whom:** after a booking is `COMPLETED`, the renter reviews the lender and the lender reviews the renter: one review each way per booking (R1). Only the booking's two people; nobody reviews themselves.
- **Window:** 14 days from completion, with a reminder on day 7 to those who haven't reviewed (R2). Completion writes `review.invited.v1` (round 1, both); a sweeper in Bookings' timer worker writes round 2 and closes windows. The timers re-check under lock, like every Bookings timer.
- **Double-blind (R3):** a review stays hidden from everyone, the other person included, until both have written theirs or the window closes. Then both are published at once (`review.created.v1` per review). Neither can change their review after seeing the other's.
- **Content (R4):** 1–5 stars and optional text up to 1000 characters, without contact details (the chat's detector in `libs/contracts`). No editing. The reviewed person may reply once, publicly, up to 500 characters, same rule.
- **Disputes (R5):** bookings that ended in a damage claim can be reviewed like any other; the review shows a "had a claim" label so readers have the context.
- **Erasure (R6):** reviews the erased person wrote stay, shown as written by a "Former member" (the stars still describe someone else); reviews about them, and their replies, are deleted. A person's own reviews are in their export, written and received.
- **Trust signals, not a score (R7):** a person's profile shows their average stars (one decimal) and number of reviews, completed rentals (either side), verified email, and verified ID (ADR-0032). `GET /users/:id/trust` and `GET /users/:id/reviews` are public, like the profile.
- **Display only (R8):** ratings never rank search results, featured items or people. Catalog keeps each lender's rating count and total from `review.created`/`.removed` (newest wins) only to show stars next to their items.
- **Events:** `review.invited.v1` (to Notifications: the invitation emails), `review.created.v1` (Catalog's stars; Notifications tells the reviewed person), `review.removed.v1` (an admin removed it, ADR-0031; carries the new rating summary). Events carry ids, the item title and stars, never the text.

## Consequences
- Bookings grows `reviews` and `review_windows` tables; a later Reviews service would take them over with the same events.
- A review may appear up to 14 days after the booking; people who never write one still see the other's after the window.
- Stars without ranking mean a badly reviewed lender still shows up; readers decide. Revisit if abuse shows up.
- Erased reviewers' text stays (with the name gone), which is fine as it's about someone else's conduct; text that identifies the erased person can be reported and removed.
