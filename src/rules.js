import { containsTrigger, normalizeText } from "./text.js";

export class RuleEngine {
  constructor(rules) {
    this.rules = rules;
    this.lastFiredAtByRule = new Map();
  }

  findEligibleMatches(transcript, now = Date.now()) {
    const normalizedTranscript = normalizeText(transcript);

    if (!normalizedTranscript) {
      return [];
    }

    const matches = [];

    for (const rule of this.rules) {
      if (!rule.enabled) {
        continue;
      }

      const lastFiredAt = this.lastFiredAtByRule.get(rule.id) ?? 0;
      if (now - lastFiredAt < rule.cooldownMs) {
        continue;
      }

      const matchedTrigger = rule.normalizedTriggers.find((trigger) =>
        containsTrigger(normalizedTranscript, trigger),
      );

      if (!matchedTrigger) {
        continue;
      }

      matches.push({
        rule,
        matchedTrigger,
        transcript: normalizedTranscript,
      });
    }

    return matches;
  }

  markFired(ruleId, at = Date.now()) {
    this.lastFiredAtByRule.set(ruleId, at);
  }
}
