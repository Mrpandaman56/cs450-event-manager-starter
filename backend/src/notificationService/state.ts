let brokerConnected = false;

export function isBrokerConnected() {
  return brokerConnected;
}

export function setBrokerConnected(connected: boolean) {
  brokerConnected = connected;
}
