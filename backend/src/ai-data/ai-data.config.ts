/**
 * Whether tracking and taste need the user's recorded consent (`user_preferences.consent.personalization === true`).
 * OPEN DECISION: the team has not confirmed the rule or the consent wording, so the default is OFF (events are accepted from any
 * signed-in user) and this switch exists so the rule can be turned on without a code change. Read at call time.
 */
export const requireConsent = (): boolean => process.env.AI_EVENTS_REQUIRE_CONSENT === 'true';
