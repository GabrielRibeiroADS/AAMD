import {
  containsTrigger,
  equalsTrigger,
  normalizeText,
  startsWithTrigger,
  stripPrefix,
} from "./text.js";

export class RuleEngine {
  constructor(rules, commandConfig = {}) {
    this.rules = rules;
    this.commandConfig = commandConfig;
    this.lastFiredAtByRule = new Map();
  }

  findMatchForRule(rule, normalizedTranscript) {
    if (rule.matchMode === "exact") {
      return (
        rule.normalizedTriggers.find((trigger) =>
          equalsTrigger(normalizedTranscript, trigger),
        ) ?? null
      );
    }

    if (rule.matchMode === "startsWith") {
      return (
        rule.normalizedTriggers.find((trigger) =>
          startsWithTrigger(normalizedTranscript, trigger),
        ) ?? null
      );
    }

    if (rule.matchMode === "command") {
      const prefixes = this.commandConfig.prefixes ?? [];

      if (prefixes.length === 0) {
        return (
          rule.normalizedTriggers.find((trigger) =>
            startsWithTrigger(normalizedTranscript, trigger),
          ) ?? null
        );
      }

      for (const prefix of prefixes) {
        const candidateTexts = [];
        const strippedStart = stripPrefix(normalizedTranscript, prefix);

        if (strippedStart !== null) {
          candidateTexts.push(strippedStart);
        }

        const infixToken = ` ${prefix} `;
        let searchIndex = normalizedTranscript.indexOf(infixToken);
        while (searchIndex !== -1) {
          const tail = normalizedTranscript
            .slice(searchIndex + infixToken.length)
            .trim();
          candidateTexts.push(tail);
          searchIndex = normalizedTranscript.indexOf(
            infixToken,
            searchIndex + infixToken.length,
          );
        }

        for (const candidateText of candidateTexts) {
          const match =
            rule.normalizedTriggers.find((trigger) =>
              startsWithTrigger(candidateText, trigger),
            ) ?? null;

          if (match) {
            return match;
          }
        }
      }

      return null;
    }

    return (
      rule.normalizedTriggers.find((trigger) =>
        containsTrigger(normalizedTranscript, trigger),
      ) ?? null
    );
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

      const matchedTrigger = this.findMatchForRule(rule, normalizedTranscript);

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
