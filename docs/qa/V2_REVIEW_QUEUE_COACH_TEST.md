# Review queue coach test (assumption 1)

Question: do coaches confirm AI-proposed labels faster, with equal accuracy, than tagging by hand?
Status: protocol only. No coach has run this yet; there are no results. Do not quote any timing as a finding.

Setup: one anonymized fixture film (fixtures only, never real Hudl data), the same 20 plays for every coach, two coaches minimum.
Order: counterbalance. Coach A does manual first, Coach B does queue first, then swap on a second set of 20 plays.

Task A, manual: tag formation, play type and personnel for each play by editing label cells. Time with a stopwatch from first play to last play.
Task B, queue: press Start review, decide each of the 20 plays' proposals with A / R / C / S. Press "Copy timing summary" at the end and paste it into the sheet.

Record per coach and task: total minutes, decisions, rejected/changed counts, and accuracy against a master key made by the owner before the test (count of final labels equal to the key).
Also ask: what did you not trust, which key did you reach for by mistake, did you use Undo.

Comparing: report total time per play and accuracy for each task side by side. With 2 to 4 coaches this is a usability signal, not a statistic; say so.
Caveat: the queue's own timing includes time spent watching film, so compare against the stopwatch total, not the median.
Decision rule (set before testing): queue is "faster" only if it is at least 30% quicker per play at no lower accuracy for most coaches. Owner may change the threshold before the first session.
