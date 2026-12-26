-- Preserve the demo ID, scores, predictions and delivery sequences.
UPDATE "matches"
SET "home_team" = 'Chennai Super Kings', "away_team" = 'Royal Challengers Bengaluru',
    "updated_at" = now()
WHERE "id" = 'demo' AND "home_team" = 'North Stars' AND "away_team" = 'Coastal Kings';
--> statement-breakpoint
-- Replace only the old simulator's placeholder names in the demo match.
WITH player_map(innings_parity, old_name, new_name) AS (VALUES
    (1, 'Demo Batter 1', 'Ruturaj Gaikwad'),
    (1, 'Demo Batter 2', 'Sanju Samson'),
    (1, 'Demo Batter 3', 'Ayush Mhatre'),
    (1, 'Demo Batter 4', 'Dewald Brevis'),
    (1, 'Demo Batter 5', 'Shivam Dube'),
    (1, 'Demo Batter 6', 'Kartik Sharma'),
    (1, 'Demo Batter 7', 'Jamie Overton'),
    (1, 'Demo Batter 8', 'Noor Ahmad'),
    (1, 'Demo Batter 9', 'Anshul Kamboj'),
    (1, 'Demo Batter 10', 'Mukesh Choudhary'),
    (1, 'Demo Bowler 1', 'Bhuvneshwar Kumar'),
    (1, 'Demo Bowler 2', 'Josh Hazlewood'),
    (1, 'Demo Bowler 3', 'Suyash Sharma'),
    (1, 'Demo Bowler 4', 'Rasikh Dar'),
    (1, 'Demo Bowler 5', 'Krunal Pandya'),
    (0, 'Demo Batter 1', 'Virat Kohli'),
    (0, 'Demo Batter 2', 'Phil Salt'),
    (0, 'Demo Batter 3', 'Rajat Patidar'),
    (0, 'Demo Batter 4', 'Devdutt Padikkal'),
    (0, 'Demo Batter 5', 'Jitesh Sharma'),
    (0, 'Demo Batter 6', 'Tim David'),
    (0, 'Demo Batter 7', 'Krunal Pandya'),
    (0, 'Demo Batter 8', 'Bhuvneshwar Kumar'),
    (0, 'Demo Batter 9', 'Josh Hazlewood'),
    (0, 'Demo Batter 10', 'Suyash Sharma'),
    (0, 'Demo Bowler 1', 'Anshul Kamboj'),
    (0, 'Demo Bowler 2', 'Noor Ahmad'),
    (0, 'Demo Bowler 3', 'Mukesh Choudhary'),
    (0, 'Demo Bowler 4', 'Jamie Overton'),
    (0, 'Demo Bowler 5', 'Rahul Chahar')
), mapped AS MATERIALIZED (
  SELECT b.id, b.batter AS old_batter, b.bowler AS old_bowler,
    COALESCE(bat.new_name, b.batter) AS new_batter,
    COALESCE(bowl.new_name, b.bowler) AS new_bowler,
    COALESCE(out_player.new_name, b.dismissed_batter) AS new_dismissed
  FROM balls b
  LEFT JOIN player_map bat ON bat.innings_parity = mod(b.innings, 2) AND bat.old_name = b.batter
  LEFT JOIN player_map bowl ON bowl.innings_parity = mod(b.innings, 2) AND bowl.old_name = b.bowler
  LEFT JOIN player_map out_player ON out_player.innings_parity = mod(b.innings, 2)
    AND out_player.old_name = b.dismissed_batter
  WHERE b.match_id = 'demo'
    AND (bat.new_name IS NOT NULL OR bowl.new_name IS NOT NULL OR out_player.new_name IS NOT NULL)
), updated_commentary AS (
  UPDATE ball_commentary c
  SET text = left(replace(replace(c.text, m.old_batter, m.new_batter), m.old_bowler, m.new_bowler), 500)
  FROM mapped m WHERE c.ball_id = m.id AND c.text IS NOT NULL
  RETURNING c.ball_id
)
UPDATE balls b
SET batter = m.new_batter, bowler = m.new_bowler, dismissed_batter = m.new_dismissed
FROM mapped m WHERE b.id = m.id;
