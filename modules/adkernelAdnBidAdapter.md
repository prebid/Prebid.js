# Overview

```
Module Name: AdKernel ADN Bidder Adapter
Module Type: Bidder Adapter
Maintainer: prebid-dev@adkernel.com
```

# Description

Connects to AdKernel Ad Delivery Network over OpenRTB 2.5.
Banner, video and native formats are supported.


# Bid Params

| Name          | Scope    | Description                                       | Example  | Type     |
|---------------|--------------------|-----------------------------------------------------------------------------------------------------------------------------------------|----------|----------|
| `pubId`     | required | Publisher ID. | 2222 | number |
| `host`      | optional         | Ad network host. Defaults to `tag.adkernel.com`. Applies only to the Prebid.js adapter.| `tag.adkernel.com`| string   |

# Test Parameters
```
var adUnits = [{
    code: 'banner-ad-div',
    mediaTypes: {
        banner: {
            sizes: [
                [300, 250],
                [300, 200] // banner sizes
            ],
        }
    },
    bids: [{
        bidder: 'adkernelAdn',
        params: {
            pubId: 50357,
            host: 'dsp.adkernel.com'
        }
    }]
}, {
    code: 'video-ad-player',
    mediaTypes: {
        video: {
            context: 'instream', // or 'outstream'
            playerSize: [640, 480] // video player size        	
        }
    },
    bids: [{
        bidder: 'adkernelAdn',
        params: {
            pubId: 50357,
            host: 'dsp.adkernel.com'
        }
    }]
}];
```
