import { Skeleton } from "./skeleton";

export default function Loading() {
  return <main className="mx-auto w-full max-w-7xl px-5 py-8 sm:px-8">
    <Skeleton kind="match" label="Loading match centre" />
  </main>;
}
