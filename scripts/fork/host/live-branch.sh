# The live branch and the image tag the live app runs, named here and nowhere else.
# Installed in the fork folder ($FORK_HOME/live-branch.sh), where the host commands source it; the docs point here.
# A new release line changes these two lines, then this file is copied over the installed one.
# scripts/fork/check-live-branch.sh, run by the gate, fails when either is written out anywhere else.
LIVE_BRANCH="${BOOKORBIT_LIVE_BRANCH:-audibox/3.12.0}"
LIVE_TAG="${BOOKORBIT_LIVE_TAG:-3.12.0}"
