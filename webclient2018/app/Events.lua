local CoreGui = game:GetService("CoreGui")

local Modules = CoreGui.RobloxGui.Modules
local SponsoredEvents = require(Modules.Shell.AccountScreen)

local fetch = SponsoredEvents.Fetch

function SponsoredEvents.Fetch(networkImpl)
	return fetch(networkImpl)(networkImpl)
end

do
	return SponsoredEvents
end
