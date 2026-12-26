import { z } from "zod";

export const deliveryDetailSchema = z.object({
  lineLength: z.enum(["full outside off", "on a good length outside off", "short on the body",
    "on the pads", "full on the stumps", "a yorker on the stumps", "a full toss"]),
  shot: z.enum(["drives through cover", "cuts behind point", "pulls towards midwicket",
    "works it to the leg side", "pushes into the off side", "defends it back down the pitch",
    "lofts it straight", "sweeps towards the leg side"]).nullable(),
  dismissal: z.enum(["bowled", "caught", "lbw"]).nullable(),
}).strict();

export type DeliveryDetail = z.infer<typeof deliveryDetailSchema>;

type Scenario = Pick<DeliveryDetail, "lineLength" | "shot">;
const scenarios: Record<"dot" | "single" | "multiple" | "four" | "six", readonly Scenario[]> = {
  dot: [
    { lineLength: "on a good length outside off", shot: "defends it back down the pitch" },
    { lineLength: "full on the stumps", shot: "defends it back down the pitch" },
  ],
  single: [
    { lineLength: "on the pads", shot: "works it to the leg side" },
    { lineLength: "full outside off", shot: "pushes into the off side" },
  ],
  multiple: [
    { lineLength: "full outside off", shot: "drives through cover" },
    { lineLength: "on the pads", shot: "works it to the leg side" },
  ],
  four: [
    { lineLength: "full outside off", shot: "drives through cover" },
    { lineLength: "short on the body", shot: "pulls towards midwicket" },
    { lineLength: "on a good length outside off", shot: "cuts behind point" },
  ],
  six: [
    { lineLength: "full outside off", shot: "lofts it straight" },
    { lineLength: "short on the body", shot: "pulls towards midwicket" },
    { lineLength: "on the pads", shot: "sweeps towards the leg side" },
  ],
};

// These details are generated for the simulation and persisted with the ball.
export function simulateDeliveryDetail(runs: number, wicket: boolean, random: () => number): DeliveryDetail {
  if (wicket) {
    const outcomes: DeliveryDetail[] = [
      { lineLength: "a yorker on the stumps", shot: null, dismissal: "bowled" },
      { lineLength: "full on the stumps", shot: null, dismissal: "lbw" },
      { lineLength: "on a good length outside off", shot: null, dismissal: "caught" },
    ];
    return outcomes[Math.floor(random() * outcomes.length)] ?? outcomes[0];
  }
  const key = runs === 0 ? "dot" : runs === 1 ? "single" : runs === 4 ? "four" : runs === 6 ? "six" : "multiple";
  const choices = scenarios[key];
  return { ...choices[Math.floor(random() * choices.length)] ?? choices[0], dismissal: null };
}
