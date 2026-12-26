import { z } from "zod";

export const chatSubmissionSchema = z.object({
  text: z.string().trim().min(1).max(500),
}).strict();

// Only these sender fields are exposed to other fans.
export type ChatMessage = {
  id: string;
  matchId: string;
  user: {
    id: string;
    name: string;
  };
  text: string;
  createdAt: string;
};
