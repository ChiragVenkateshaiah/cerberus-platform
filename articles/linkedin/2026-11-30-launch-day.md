# How do you deliver a 200+ GB game to millions at midnight? I recreated GTA VI's launch on AWS to find out

*A hands-on rebuild of the pre-load, the midnight unlock, the day-one patch and the stampede: 1 million licence checks, 0 failures, and 400 requests that reached storage only 8 times.*

*Published on LinkedIn, 2026-11-30 08:30 IST. This is a one-off post, not part of the weekly series.*

![Real jq output from the Run D stampede: 400 requests, 8 trips to origin](../../docs/img/launch/launch.gif)

Everyone was excited about GTA VI. I kept asking a different question:
how do you get a 200+ GB game to millions of players worldwide, at midnight, without breaking anything?

For game lovers and cloud architects alike, it was one of the biggest internet events ever.

So I read AWS's official write-up on how Amazon CloudFront, one of the networks behind the launch, helped deliver it. Then I rolled up my sleeves and recreated the delivery on AWS myself, scenario by scenario.

What AWS reported:
- 122 Tbps of gaming traffic on CloudFront at the peak (downloads plus Twitch video)
- The game unlocked at local midnight, one region at a time
- Most players pre-loaded, then took a day-one patch

What I built and ran (50 simulated players, one AWS region):
- Pre-load: about 215 GB delivered in 30 minutes
- Unlock: the licence check flipped from "not yet" to "yes". First "yes" 0.8 seconds after release.
- Day-one patch: on every player's machine within 37 seconds
- 1,000,001 licence checks, 0 failed requests
- Stampede: 400 simultaneous requests for a brand-new patch. Only 8 reached the main storage.
- Telemetry: 100M simulated events processed, every data-quality check passed

That stampede result is my favourite.
The servers near the players (the "edge") fetch one copy of each file and hand it to everyone who is waiting.
The main storage barely notices.

My peak hit 15.3 Gbps: a 1/8,000-scale model of AWS's 122 Tbps launch-day peak.

And it was lean. About $6.63 in total, with a $25 stop rule in place. Everything was torn down afterwards, 0 resources left.

Why I did it: I want to do cloud engineering on AWS for exactly these moments. Rebuilding one of the biggest launches on the internet, hands-on, is the best way I know to understand how complex systems behave under pressure, and how to keep them standing.

My takeaway: a launch is not one spike.
It is a pre-load, a midnight unlock, a patch and a stampede. Each one stresses a different part of the system. Test them all.

Short video of the runs below.

AWS article:
https://aws.amazon.com/blogs/networking-and-content-delivery/how-amazon-cloudfront-helped-deliver-grand-theft-auto-vi-to-players/

Code and notes (personal project, not affiliated with Rockstar Games or AWS):
github.com/ChiragVenkateshaiah/cerberus-platform

Gamers: which part would you have tested first?

#AWS #CloudFront #CloudComputing #GTAVI #DevOps
