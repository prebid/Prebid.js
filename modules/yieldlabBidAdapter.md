# Overview

```
Module Name: Yieldlab Bidder Adapter
Module Type: Bidder Adapter
Maintainer: solutions@yieldlab.de
```

# Description

Module that connects to Yieldlab's demand sources

# Test Parameters

```javascript
const adUnits = [
    {
        code: 'banner',
        sizes: [ [ 728, 90 ] ],
        bids: [{
            bidder: 'yieldlab',
            params: {
                adslotId: '5220336',
                supplyId: '1381604',
                targeting: {
                    key1: 'value1',
                    key2: 'value2'
                },
                extId: 'abc',
                iabContent: {
                    id: 'some_id',
                    episode: 1,
                    title: 'some title',
                    series: 'some series',
                    season: 's1',
                    artist: 'John Doe',
                    genre: 'some genre',
                    isrc: 'CC-XXX-YY-NNNNN',
                    url: 'http://foo_url.de',
                    cat: [ 'IAB1-1', 'IAB1-2', 'IAB2-10' ],
                    context: 7,
                    keywords: 'k1,k2',
                    live: 0
                }
            }
        }]
    },
    {
        code: 'video',
        sizes: [ [ 640, 480 ] ],
        mediaTypes: {
            video: {
                context: 'instream' // or 'outstream'
            }
        },
        bids: [{
            bidder: 'yieldlab',
            params: {
                adslotId: '5220339',
                supplyId: '1381604',
                // outstream only
                playerConfig: {
                    audio: false,
                    maxVolume: 0.5
                }
            }
        }]
    },
    {
        code: 'native',
        mediaTypes: {
            native: {
                // native config
            }
        },
        bids: [{
            bidder: 'yieldlab',
            params: {
                adslotId: '5220339',
                supplyId: '1381604'
            }
        }]
    }
];
```

# Multi-Format Setup

A general overview of how to set up multi-format ads can be found in the offical Prebid.js docs. See: [show multi-format ads](https://docs.prebid.org/dev-docs/show-multi-format-ads.html)

When setting up multi-format ads with Yieldlab make sure to always add at least one eligible Adslot per given media type in the ad unit configuration.

```javascript
const adUnit = {
    code: 'multi-format-adslot',
    mediaTypes: {
        banner: {
            sizes: [ [ 728, 90 ] ]
        },
        native: {
            // native config
        }
    },
    bids: [
        // banner Adslot
        { bidder: 'yieldlab', params: { adslotId: '1234', supplyId: '42' } },
        // native Adslot
        { bidder: 'yieldlab', params: { adslotId: '2345', supplyId: '42' } }
    ]
};
```

# Outstream Player Settings

Yieldlab renders outstream video with the Virtual Minds out.stream player. Use `params.playerConfig` to configure the player per Adslot: each key is set as the player's `ma_<key>` variable right before the player of that Adslot's bid starts, so `audio: false` sets `ma_audio` and `maxVolume: 0.5` sets `ma_maxVolume`.

Only one Yieldlab outstream ad per page is supported.

`width`, `height`, `vastUrl`, `vastXml` and `container` come from the bid and the ad unit, and `playerConfig` does not override them. A `playerConfig` that is not an object is ignored.

```javascript
params: {
    adslotId: '5220339',
    supplyId: '1381604',
    playerConfig: {
        audio: false,    // stay muted until the speaker button is clicked
        maxVolume: 0.5
    }
}
```

# Price Floors

Floors from the [Price Floors module](https://docs.prebid.org/dev-docs/modules/floors.html) are sent with each impression: the ad unit's floor, and for each of its media types the floor configured for that media type where it differs. Yieldlab applies the floor of the media type the Adslot is set up for, so a multi-format ad unit is floored as configured for the media type it serves. Floors are looked up in EUR; Yieldlab converts a USD floor and ignores a floor in any other currency.
