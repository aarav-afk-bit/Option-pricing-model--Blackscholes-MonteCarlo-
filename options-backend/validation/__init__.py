"""
Model validation: checks that the calibrated models describe the market rather
than memorise today's quotes (overfitting), and diagnostics on the quotes
themselves. Every check works on a `montecarlo.calibrate.Market`.
"""
