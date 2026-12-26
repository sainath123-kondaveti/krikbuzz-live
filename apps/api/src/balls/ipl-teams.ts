// Demo lineups drawn from the IPL 2027 retained squads.
// These are simulated playing XIs and bowling rotations.
export const demoTeams = {
  csk: {
    name: "Chennai Super Kings",
    batters: ["Ruturaj Gaikwad", "Sanju Samson", "Ayush Mhatre", "Dewald Brevis", "Shivam Dube",
      "Kartik Sharma", "Jamie Overton", "Noor Ahmad", "Anshul Kamboj", "Mukesh Choudhary", "Rahul Chahar"],
    bowlers: ["Anshul Kamboj", "Noor Ahmad", "Mukesh Choudhary", "Jamie Overton", "Rahul Chahar"],
  },
  rcb: {
    name: "Royal Challengers Bengaluru",
    batters: ["Virat Kohli", "Phil Salt", "Rajat Patidar", "Devdutt Padikkal", "Jitesh Sharma",
      "Tim David", "Krunal Pandya", "Bhuvneshwar Kumar", "Josh Hazlewood", "Suyash Sharma", "Rasikh Dar"],
    bowlers: ["Bhuvneshwar Kumar", "Josh Hazlewood", "Suyash Sharma", "Rasikh Dar", "Krunal Pandya"],
  },
} as const;

export function getDemoPlayers(innings: number, wickets: number, over: number) {
  const batting = innings % 2 === 1 ? demoTeams.csk : demoTeams.rcb;
  const bowling = innings % 2 === 1 ? demoTeams.rcb : demoTeams.csk;
  return {
    batter: batting.batters[Math.min(wickets, batting.batters.length - 1)],
    bowler: bowling.bowlers[(over - 1) % bowling.bowlers.length],
  };
}
