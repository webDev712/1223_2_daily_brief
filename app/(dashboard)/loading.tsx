import Loader from "../src/components/Loader";

export default function Loading() {
  return <div className="route-loading"><Loader block /><Loader block /></div>;
}
