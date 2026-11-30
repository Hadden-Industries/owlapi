# The work behind OwlAPI

The estimated base budget to reproduce the work behind OwlAPI is **US$4.51 million in-house** or **US$5.39 million through a vendor**.
The 30 November 2026 assessment models **38,700.5 team hours** for an ordinary US onshore team working without AI assistance.
It covers development through the 29 November 2026 source snapshot for 0.1.0.
[OwlAPI commit `b14cc6dc`](https://github.com/Hadden-Industries/owlapi/commit/b14cc6dcabe129b956b0f8cd2bb743c849a3db5d)

## Base budget by scope

Costs are in November 2026 US dollars, rounded to the nearest dollar.
Both delivery options include purchased services and direct expenses.

| Scope                                               | Team hours |   In-house |     Vendor | Evidence                                                                            |
| --------------------------------------------------- | ---------: | ---------: | ---------: | ----------------------------------------------------------------------------------- |
| Eligible WebVOWL work and OwlAPI through the cutoff |     28,671 | $3,305,202 | $3,956,161 | [Through-cutoff report (PDF)](development-investment/2026-11-30-through-cutoff.pdf) |
| OwlAPI work after the cutoff                        |   10,029.5 | $1,205,852 | $1,431,672 | [Increment report (PDF)](development-investment/2026-11-30-increment.pdf)           |

The first report assigns 27,304 base hours to standalone OwlAPI and 1,367 hours to eligible WebVOWL prototype work and producer handoff.
[13 November cutoff commit `3191b95a`](https://github.com/Hadden-Industries/owlapi/commit/3191b95a884fdc4567719d411a8387a9d2b87efd)

The increment covers the following 288 commits, starting with the library, tests, and delivery tools already in place at the cutoff.
Its work packages include Java interoperability checks, streaming and storage integration, and release engineering.
[Post-cutoff commit range](https://github.com/Hadden-Industries/owlapi/compare/3191b95a884fdc4567719d411a8387a9d2b87efd...b14cc6dcabe129b956b0f8cd2bb743c849a3db5d)

The combined budget counts reused work once.

## Combined scenarios

| Scenario  | Team hours |   In-house |      Vendor |
| --------- | ---------: | ---------: | ----------: |
| Favorable |   16,473.5 | $1,921,873 |  $2,294,598 |
| Base      |   38,700.5 | $4,511,054 |  $5,387,833 |
| Adverse   |     75,375 | $8,796,985 | $10,506,654 |

The combined budgets add the two scopes before rounding.
The scenarios vary effort and purchased services, with the adverse case allowing more time for investigation, integration, and repeated qualification.

## How the estimate was made

Reviewers estimated each work package from technical descriptions and checked the results against the project record for overlap and missing activities.
The model budgets for an ordinary team to learn the domain, integrate existing open-source components, investigate failures, and carry out independent verification and release work.
The in-house option uses fully loaded US staffing costs, and the vendor option prices the same work at US vendor rates.
The combined base includes allowances for 322 hours of outside counsel and 58 hours of domain consultation, as well as CI, test services, and equipment.

The earlier assessment covered standalone OwlAPI through the 13 November cutoff and estimated 27,550 team hours and US$3.64 million in-house in the base case.
[Original estimate](https://github.com/Hadden-Industries/owlapi/blob/b34ccd5c02a5516065da440bb40f43bcd9387c21/docs/development-investment.md)

Maksym Shostak makes OwlAPI available at no charge under the terms of the project licence.
[Project licence](../LICENSE)
