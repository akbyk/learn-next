# TCP Congestion Control

Sender keeps a congestion window (cwnd). Slow start doubles it each RTT until ssthresh, then congestion avoidance adds about one MSS per RTT.

Three duplicate ACKs: fast retransmit, halve cwnd. Timeout: back to slow start. CUBIC is the Linux default and grows as a cubic function of time since the last loss.
