"use client"

import { Switch } from "./ui/switch"
import { useConfig } from "@/contexts/ConfigContext"
import {
  BetaFeatureKey,
  BETA_FEATURE_NAMES,
  BETA_FEATURE_DESCRIPTIONS
} from "@/types/betaFeatures"

export function BetaSettings() {
  const { betaFeatures, toggleBetaFeature } = useConfig();

  const featureOrder: BetaFeatureKey[] = ['importAndRetranscribe'];

  return (
    <div className="mt-6 space-y-4">
      <div className="rounded-lg border border-border bg-card divide-y divide-border">
        {featureOrder.map((featureKey) => (
          <div
            key={featureKey}
            className="flex items-center justify-between gap-6 px-5 py-4"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-medium text-foreground">
                  {BETA_FEATURE_NAMES[featureKey]}
                </h3>
                <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-border text-muted-foreground">
                  Experimental
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                {BETA_FEATURE_DESCRIPTIONS[featureKey]}
              </p>
            </div>

            <div className="shrink-0">
              <Switch
                checked={betaFeatures[featureKey]}
                onCheckedChange={(checked) => toggleBetaFeature(featureKey, checked)}
              />
            </div>
          </div>
        ))}
      </div>

      <p className="text-xs text-muted-foreground px-1">
        Experimental features are still under active testing. Disabling them hides their controls without affecting saved meetings.
      </p>
    </div>
  );
}
