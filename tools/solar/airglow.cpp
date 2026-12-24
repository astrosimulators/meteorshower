// SPDX-License-Identifier: AGPL-3.0-only
// Airglow arrives from emitting shells above the atmosphere.
#include "diffuse.h"

int main() {
    const DiffuseTransport transport;
    vector<Sight> view;
    // stdin starts with a list of (site km, sine of altitude) pairs.
    // Each subsequent spectral bin yields one row of transfer factors.
    int nview;
    if (scanf("%d", &nview) != 1 || nview <= 0)
        return 2;
    double h, m;
    for (int i = 0; i < nview; i++) {
        if (scanf("%lf%lf", &h, &m) != 2)
            return 3;
        view.push_back(sight(h, m));
    }
    Band b;
    while (scanf("%lf%lf%lf%lf%lf", &b.shell, &b.gas, &b.dust, &b.ozone, &b.other) == 5) {
        const auto field = transport.solve(b);
        for (const auto &ray : view)
            printf("%.15g ", received(ray, b, field));
        printf("\n");
    }
}
