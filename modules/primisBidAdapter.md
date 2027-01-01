# Overview

```
Module Name:  Primis Bid Adapter
Module Type:  Bidder Adapter
Maintainer: gabriel@nexx360.io
```

# Description

Connects to Primis network for bids.

To use us as a bidder you must have an account and an active "tagId" or "placement" from us.

# Test Parameters

## Web

### Display
```
var adUnits = [
   // Banner adUnit
   {
      code: 'banner-div',
      mediaTypes: {
        banner: {
          sizes: [[300, 250], [300,600]]
        }
      },
      bids: [{
         bidder: 'primis',
         params: {
            tagId: 'testnexx'
         }
       }]
   },
];
```

### Video Instream
```
    var videoAdUnit = {
        code: 'video1',
        mediaTypes: {
            video: {
                playerSize: [640, 480],
                context: 'instream'
            }
        },
        bids: [{
            bidder: 'primis',
            params: {
              placement: 'TEST_PLACEMENT'
            }
        }]
    };
```
