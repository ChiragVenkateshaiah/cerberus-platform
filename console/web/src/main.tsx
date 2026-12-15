import { render } from "solid-js/web";

import { ConnectView } from "./connect";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
render(() => <ConnectView />, root);
