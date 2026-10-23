import { MatchesScreen } from './home';

// Home's list pinned to the LIVE feed — same rows, same 20s refresh and score
// pulse, without the date strip.
export default function Live() {
  return <MatchesScreen liveOnly />;
}
