cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.44.0"
  sha256 arm:   "aa1feb644d8c61ffa5ade8610c0ce0fa5db20c9997029d683c72a882c0984e4c",
         intel: "81d4654cef471b35fc5bbfa119e458097b0f7a92b28fca70a51f3f08858b8618"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
