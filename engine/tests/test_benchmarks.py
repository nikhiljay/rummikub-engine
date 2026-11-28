from benchmarks.league import summary


def record(seed, seat, credit):
    return dict(
        seed=seed,
        seat=seat,
        credit=credit,
        times=[0.1],
        completed=[16],
        changed=0,
        forecast=None,
    )


def test_paired_summary_clusters_seats_and_splits_ties():
    records = [
        record(0, -1, [1, 0]),
        record(0, 0, [0.5, 0.5]),
        record(0, 1, [0.5, 0.5]),
        record(1, -1, [0, 1]),
        record(1, 0, [1, 0]),
        record(1, 1, [0, 1]),
    ]
    result = summary(records, 2)
    assert result["completed_pairs"] == 4
    assert result["independent_deals"] == 2
    assert result["greedy_win_credit"] == 0.5
    assert result["strategic_win_credit"] == 0.75
    assert result["paired_gain"] == 0.25
    assert result["deal_bootstrap_95"] == [0, 0.5]


def test_censored_games_do_not_become_losses():
    result = summary(
        [record(0, -1, [1, 0]), record(0, 0, None), record(0, 1, [0, 1])], 2
    )
    assert result["censored_games"] == 1
    assert result["completed_pairs"] == 1
    assert result["strategic_win_credit"] == 1
